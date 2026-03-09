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
import { RepaymentError, RepaymentRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { AuthorizeRepaymentDto, PrepareRepaymentDto } from "./repayment.dto.js";

@Controller("v1/organizations/:organizationId/repayments")
@UseGuards(SandboxAuthGuard)
export class RepaymentController {
  private readonly repayments: RepaymentRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) {
    this.repayments = new RepaymentRepository(database.pool);
  }
  @Get("invoices/:invoiceId/context") public async context(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "repayment.read");
    const context = await this.repayments.context(organizationId, invoiceId);
    if (!context) throw new NotFoundException({ code: "REPAYMENT_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header(
      "etag",
      `\"invoice:${context.invoice.version}:totals:${context.totals.version}\"`,
    );
    return context;
  }
  @Post("invoices/:invoiceId/intents") public async prepare(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: PrepareRepaymentDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "repayment.prepare");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.repayments.prepare({
          payerOrganizationId: organizationId,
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
  @Post("intents/:repaymentId/authorizations")
  @HttpCode(202)
  public async authorize(
    @Param("organizationId") organizationId: string,
    @Param("repaymentId") repaymentId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: AuthorizeRepaymentDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "repayment.authorize");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.repayments.authorize({
          payerOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          repaymentId,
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
    action: () => Promise<
      import("@blockslips/database").RepaymentCommandResult
    >,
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
      if (!(error instanceof RepaymentError)) throw error;
      if (error.code === "REPAYMENT_NOT_FOUND")
        throw new NotFoundException({ code: error.code });
      if (
        [
          "AMOUNT_INVALID",
          "INSTRUCTION_EXPIRED",
          "DISCLOSURE_REQUIRED",
          "ALLOCATION_INVARIANT_FAILED",
        ].includes(error.code)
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
