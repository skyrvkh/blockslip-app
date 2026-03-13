import { createHash } from "node:crypto";
import {
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import {
  VerificationError,
  VerificationRepository,
} from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { ClaimReviewDto, DecideReviewDto } from "./verification.dto.js";
@Controller("v1/organizations/:organizationId/verification/reviews")
@UseGuards(SandboxAuthGuard)
export class VerificationController {
  private readonly reviews: VerificationRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) {
    this.reviews = new VerificationRepository(database.pool);
  }
  @Get() public async queue(
    @Param("organizationId") organizationId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "verification.read");
    response.header("cache-control", "private, no-store");
    return {
      profile: "sandbox_testnet",
      ...(await this.reviews.queue(organizationId, request.session!.userId)),
    };
  }
  @Get(":reviewId") public async context(
    @Param("organizationId") organizationId: string,
    @Param("reviewId") reviewId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "verification.read");
    const result = await this.reviews.context(
      organizationId,
      request.session!.userId,
      reviewId,
    );
    if (!result) throw new NotFoundException({ code: "REVIEW_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header("etag", `\"review:${result.review.version}\"`);
    return {
      profile: "sandbox_testnet",
      ...result,
      permittedActions: {
        claim: {
          enabled:
            result.review.state === "pending" &&
            result.review.assignment === "unassigned",
        },
        decide: {
          enabled:
            result.review.state === "in_review" &&
            result.review.assignment === "assigned_to_me",
        },
      },
      observedAt: new Date().toISOString(),
    };
  }
  @Post(":reviewId/claim") public async claim(
    @Param("organizationId") organizationId: string,
    @Param("reviewId") reviewId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: ClaimReviewDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "verification.claim");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.reviews.claim({
          verifierOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          reviewId,
          expectedVersion: command.expectedVersion,
          idempotencyKey: key!,
          requestHash: createHash("sha256")
            .update(JSON.stringify(command))
            .digest(),
          correlationId,
        }),
      response,
    );
  }
  @Post(":reviewId/decisions") public async decide(
    @Param("organizationId") organizationId: string,
    @Param("reviewId") reviewId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: DecideReviewDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true })
    response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "verification.decide");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.reviews.decide({
          verifierOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          reviewId,
          expectedVersion: command.expectedVersion,
          decision: command.decision,
          reasonCode: command.reasonCode,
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
      import("@blockslips/database").VerificationCommandResult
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
      if (!(error instanceof VerificationError)) throw error;
      if (error.code === "REVIEW_NOT_FOUND")
        throw new NotFoundException({ code: error.code });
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
