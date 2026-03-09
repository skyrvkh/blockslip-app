import { createHash } from "node:crypto";
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UnprocessableEntityException,
  UseGuards,
} from "@nestjs/common";
import { FundingError, FundingRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { AuthorizeFundingDto, PrepareFundingDto } from "./funding.dto.js";

@Controller("v1/organizations/:organizationId/funding")
@UseGuards(SandboxAuthGuard)
export class FundingController {
  private readonly funding: FundingRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) {
    this.funding = new FundingRepository(database.pool);
  }

  @Get("invoices/:invoiceId/advance-context")
  public async context(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "funding.read");
    const context = await this.funding.context(organizationId, invoiceId);
    if (!context) throw new NotFoundException({ code: "FUNDING_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header("etag", `\"invoice:${context.invoice.version}\"`);
    return context;
  }

  @Post("invoices/:invoiceId/advance-intents")
  public async prepare(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: PrepareFundingDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "funding.prepare");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.funding.prepare({
          funderOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          invoiceId,
          ...command,
          idempotencyKey: key!,
          requestHash: createHash("sha256")
            .update(JSON.stringify(command))
            .digest(),
          correlationId,
        }),
      response,
    );
  }

  @Post("advance-intents/:intentId/authorizations")
  @HttpCode(202)
  public async authorize(
    @Param("organizationId") organizationId: string,
    @Param("intentId") intentId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: AuthorizeFundingDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "funding.authorize");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.funding.authorize({
          funderOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          intentId,
          ...command,
          idempotencyKey: key!,
          requestHash: createHash("sha256")
            .update(JSON.stringify(command))
            .digest(),
          correlationId,
        }),
      response,
    );
  }

  private async execute(
    action: () => Promise<import("@blockslips/database").FundingCommandResult>,
    response: { header(name: string, value: string): void },
  ) {
    try {
      const result = await action();
      response.header(
        "idempotency-replayed",
        result.replayed ? "true" : "false",
      );
      const { replayed: _replayed, ...body } = result;
      return body;
    } catch (error) {
      if (!(error instanceof FundingError)) throw error;
      if (error.code === "FUNDING_NOT_FOUND")
        throw new NotFoundException({ code: error.code });
      if (
        ["READINESS_BLOCKED", "DISCLOSURE_REQUIRED", "OFFER_EXPIRED"].includes(
          error.code,
        )
      )
        throw new UnprocessableEntityException({ code: error.code });
      throw new ConflictException({ code: error.code });
    }
  }
  private permission(request: AuthenticatedRequest, permission: string) {
    if (!request.session!.permissions.includes(permission))
      throw new ForbiddenException({ code: "ACTION_NOT_PERMITTED" });
  }
  private headers(key: string | undefined, csrf: string | undefined) {
    if (!key)
      throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (csrf !== "sandbox-csrf")
      throw new ForbiddenException({ code: "CSRF_INVALID" });
  }
}
