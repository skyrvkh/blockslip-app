import { createHash } from "node:crypto";
import { BadRequestException, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, Res, UseGuards, Body } from "@nestjs/common";
import { OriginationPolicyError, OriginationRepository, PersistenceConflictError } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { CreateInvoiceDto } from "./invoice.dto.js";

@Controller("v1/organizations/:organizationId/invoices")
@UseGuards(SandboxAuthGuard)
export class InvoiceController {
  private readonly origination: OriginationRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) { this.origination = new OriginationRepository(database.pool); }

  @Get("create-context")
  public async context(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: { header(name: string, value: string): void }): Promise<object> {
    if (!request.session!.permissions.includes("invoice.create")) throw new ForbiddenException({ code: "INVOICE_CREATE_FORBIDDEN" });
    const context = await this.origination.context(organizationId);
    if (!context) throw new NotFoundException({ code: "ORGANIZATION_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    const today = new Date().toISOString().slice(0, 10);
    return { organization: context.organization, buyerOptions: context.buyers.map((buyer) => ({ ...buyer, disabledReason: buyer.enabled ? null : "Buyer is not eligible" })), assetOptions: context.assets.map((asset) => ({ ...asset, enabled: true, disabledReason: null })), defaults: { issueDate: today, assetContract: context.assets[0]?.assetContract ?? null }, policy: { version: "sandbox-origination-v1", minTenorDays: 1, maxTenorDays: 90, referenceMaxLength: 80, descriptionMaxLength: 1000 }, permittedActions: { create: { enabled: true, disabledReason: null }, buyerDirectoryRoute: `/app/organizations/${organizationId}/seller/buyers` }, idempotency: { required: true, retentionHours: 24 } };
  }

  @Post()
  @HttpCode(201)
  public async create(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Body() command: CreateInvoiceDto, @Headers("idempotency-key") idempotencyKey: string | undefined, @Headers("x-csrf-token") csrf: string | undefined, @Headers("x-correlation-id") correlationId: string, @Res({ passthrough: true }) response: { header(name: string, value: string): void }): Promise<object> {
    if (!request.session!.permissions.includes("invoice.create")) throw new ForbiddenException({ code: "INVOICE_CREATE_FORBIDDEN" });
    if (!idempotencyKey) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
    const issue = new Date(`${command.data.issueDate}T00:00:00.000Z`);
    const due = new Date(`${command.data.dueDate}T00:00:00.000Z`);
    const tenor = Math.round((due.getTime() - issue.getTime()) / 86_400_000);
    if (tenor < 1 || tenor > 90) throw new BadRequestException({ code: "TENOR_OUTSIDE_POLICY", field: "data.dueDate" });
    const requestHash = createHash("sha256").update(JSON.stringify(command)).digest();
    try {
      const result = await this.origination.createDraft({ organizationId,actorUserId:request.session!.userId,...command.data,idempotencyKey,correlationId,requestHash });
      response.header("location", result.invoice.route);
      response.header("idempotent-replay", result.replayed ? "true" : "false");
      const { replayed: _replayed, ...contract } = result;
      return contract;
    } catch (error) {
      if (error instanceof PersistenceConflictError) throw new ConflictException({ code: error.code });
      if (error instanceof OriginationPolicyError) throw new BadRequestException({ code: error.code });
      throw error;
    }
  }
}
