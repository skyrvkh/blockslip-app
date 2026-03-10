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
import { ComplianceError, ComplianceRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { ComplianceProvider } from "./compliance-provider.js";
import { DecideComplianceCaseDto, RunScreeningDto } from "./compliance.dto.js";
import { DatabaseProvider } from "./database.provider.js";

@Controller("v1/organizations/:organizationId/compliance")
@UseGuards(SandboxAuthGuard)
export class ComplianceController {
  private readonly compliance: ComplianceRepository;
  public constructor(
    @Inject(DatabaseProvider) database: DatabaseProvider,
    @Inject(ComplianceProvider) private readonly provider: ComplianceProvider,
  ) {
    this.compliance = new ComplianceRepository(database.pool);
  }

  @Get("counterparties")
  public async workspace(
    @Param("organizationId") organizationId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "compliance.read");
    response.header("cache-control", "private, no-store");
    return this.compliance.workspace(organizationId);
  }

  @Get("counterparties/:subjectOrganizationId")
  public async detail(
    @Param("subjectOrganizationId") subjectOrganizationId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "compliance.read");
    const detail = await this.compliance.detail(subjectOrganizationId);
    if (!detail) throw new NotFoundException({ code: "COUNTERPARTY_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    response.header("etag", `\"compliance-profile:${detail.counterparty.version}\"`);
    return detail;
  }

  @Post("counterparties/:subjectOrganizationId/screenings")
  public async screen(
    @Param("organizationId") organizationId: string,
    @Param("subjectOrganizationId") subjectOrganizationId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: RunScreeningDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string | undefined,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "compliance.screen");
    this.headers(key, csrf);
    const provider = await this.provider.screen({
      subjectOrganizationId,
      scenario: command.scenario,
      requestToken: createHash("sha256").update(`${organizationId}:${key}`).digest("hex"),
    });
    return this.execute(
      () =>
        this.compliance.recordScreening({
          operatorOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          subjectOrganizationId,
          expectedProfileVersion: command.expectedProfileVersion,
          provider,
          checks: ["business", "sanctions", "wallet"],
          idempotencyKey: key!,
          requestHash: createHash("sha256").update(JSON.stringify(command)).digest(),
          correlationId: correlationId ?? key!,
        }),
      response,
    );
  }

  @Post("cases/:caseId/decisions")
  public async decide(
    @Param("organizationId") organizationId: string,
    @Param("caseId") caseId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: DecideComplianceCaseDto,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string | undefined,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ) {
    this.permission(request, "compliance.decide");
    this.headers(key, csrf);
    return this.execute(
      () =>
        this.compliance.decideCase({
          operatorOrganizationId: organizationId,
          actorUserId: request.session!.userId,
          caseId,
          expectedVersion: command.expectedVersion,
          outcome: command.outcome,
          rationale: command.rationale,
          idempotencyKey: key!,
          requestHash: createHash("sha256").update(JSON.stringify(command)).digest(),
          correlationId: correlationId ?? key!,
        }),
      response,
    );
  }

  private async execute(
    action: () => Promise<Awaited<ReturnType<ComplianceRepository["recordScreening"]>>>,
    response: { header(name: string, value: string): void },
  ) {
    try {
      const result = await action();
      response.header("idempotency-replayed", result.replayed ? "true" : "false");
      const { replayed: _replayed, ...body } = result;
      return body;
    } catch (error) {
      if (!(error instanceof ComplianceError)) throw error;
      if (["COUNTERPARTY_NOT_FOUND", "CASE_NOT_FOUND"].includes(error.code))
        throw new NotFoundException({ code: error.code });
      throw new ConflictException({ code: error.code });
    }
  }

  private permission(request: AuthenticatedRequest, permission: string) {
    if (!request.session!.permissions.includes(permission))
      throw new ForbiddenException({ code: "ACTION_NOT_PERMITTED" });
  }
  private headers(key: string | undefined, csrf: string | undefined) {
    if (!key) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
  }
}
