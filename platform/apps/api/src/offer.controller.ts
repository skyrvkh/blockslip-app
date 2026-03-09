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
import { OfferError, OfferRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import {
  AcceptOfferDto,
  CreateOfferDto,
  WithdrawOfferDto,
} from "./offer.dto.js";
@Controller("v1/organizations/:organizationId")
@UseGuards(SandboxAuthGuard)
export class OfferController {
  private readonly offers: OfferRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) {
    this.offers = new OfferRepository(database.pool);
  }
  @Get("funding/opportunities") public async opportunities(
    @Param("organizationId") organizationId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "opportunity.read");
    response.header("cache-control", "private, no-store");
    return {
      profile: "sandbox_testnet",
      ...(await this.offers.opportunities(organizationId)),
    };
  }
  @Get("funding/opportunities/:invoiceId") public async opportunity(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "opportunity.read");
    const result = await this.offers.opportunity(organizationId, invoiceId);
    if (!result) throw new NotFoundException({ code: "OPPORTUNITY_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header("etag", `\"invoice:${result.opportunity.invoiceVersion}\"`);
    return {
      profile: "sandbox_testnet",
      ...result,
      permittedActions: { makeOffer: { enabled: true } },
    };
  }
  @Post("funding/opportunities/:invoiceId/offers") public async create(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: CreateOfferDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "offer.create");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.offers.createOffer({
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
  @Get("invoices/:invoiceId/offers") public async sellerOffers(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "offer.read");
    const result = await this.offers.sellerOffers(organizationId, invoiceId);
    if (!result) throw new NotFoundException({ code: "INVOICE_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header("etag", `\"invoice:${result.invoice.version}\"`);
    return {
      profile: "sandbox_testnet",
      ...result,
      permittedActions: {
        accept: { enabled: result.invoice.state === "offer_made" },
      },
    };
  }
  @Post("funding/offers/:offerId/withdrawal")
  @HttpCode(200)
  public async withdraw(
    @Param("organizationId") organizationId: string,
    @Param("offerId") offerId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: WithdrawOfferDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "offer.withdraw");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.offers.withdrawOffer({
          funderOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          offerId,
          expectedOfferVersion: command.expectedOfferVersion,
          idempotencyKey: key!,
          requestHash: createHash("sha256")
            .update(JSON.stringify(command))
            .digest(),
          correlationId,
        }),
      response,
    );
  }
  @Post("invoices/:invoiceId/offers/:offerId/acceptance")
  @HttpCode(200)
  public async accept(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Param("offerId") offerId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: AcceptOfferDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "offer.accept");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.offers.acceptOffer({
          sellerOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          invoiceId,
          offerId,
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
    action: () => Promise<import("@blockslips/database").OfferCommandResult>,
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
      if (!(error instanceof OfferError)) throw error;
      if (
        [
          "OPPORTUNITY_NOT_FOUND",
          "INVOICE_NOT_FOUND",
          "OFFER_NOT_FOUND",
        ].includes(error.code)
      )
        throw new NotFoundException({ code: error.code });
      if (
        [
          "TERMS_INVALID",
          "EXPIRY_INVALID",
          "MANDATE_BLOCKED",
          "EXPOSURE_LIMIT_EXCEEDED",
          "DISCLOSURE_REQUIRED",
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
