import { createHash } from "node:crypto";
import { Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException, Inject, NotFoundException, Param, Post, Req, Res, UseGuards } from "@nestjs/common";
import { LiquidityPoolError, LiquidityPoolRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { PoolAllocationDto, PoolAmountDto, PoolLossDto, PoolRepaymentDto, PoolStateDto, PoolTransferDto, PoolWithdrawalDto } from "./pool.dto.js";

@Controller("v1/organizations/:organizationId/pools")
@UseGuards(SandboxAuthGuard)
export class PoolController {
  private readonly pools: LiquidityPoolRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) { this.pools = new LiquidityPoolRepository(database.pool); }

  @Get()
  public async workspace(@Param("organizationId") organizationId: string, @Req() request: AuthenticatedRequest, @Res({ passthrough: true }) response: { header(name: string, value: string): void }) {
    this.permission(request, "pool.read"); response.header("cache-control", "private, no-store"); return this.pools.workspace(organizationId);
  }

  @Post(":poolId/deposits")
  public deposit(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolAmountDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.deposit"); return this.execute(request, key, csrf, body, response!, () => this.pools.deposit({ organizationId, actorUserId: request.session!.userId, poolId, amount: BigInt(body.amount), idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post(":poolId/withdrawals") @HttpCode(202)
  public withdraw(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolWithdrawalDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.withdraw"); return this.execute(request, key, csrf, body, response!, () => this.pools.requestWithdrawal({ organizationId, actorUserId: request.session!.userId, poolId, shares: BigInt(body.shares), idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post(":poolId/transfers")
  public transfer(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolTransferDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.transfer"); return this.execute(request, key, csrf, body, response!, () => this.pools.transfer({ organizationId, actorUserId: request.session!.userId, poolId, toOrganizationId: body.toOrganizationId, shares: BigInt(body.shares), idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post(":poolId/allocations")
  public allocate(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolAllocationDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.allocate"); return this.execute(request, key, csrf, body, response!, () => this.pools.allocate({ managerOrganizationId: organizationId, actorUserId: request.session!.userId, poolId, invoiceId: body.invoiceId, advanceAmount: BigInt(body.advanceAmount), expectedRepayment: BigInt(body.expectedRepayment), idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post("allocations/:allocationId/repayments")
  public repay(@Param("organizationId") organizationId: string, @Param("allocationId") allocationId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolRepaymentDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.repay"); return this.execute(request, key, csrf, body, response!, () => this.pools.repay({ managerOrganizationId: organizationId, actorUserId: request.session!.userId, allocationId, amount: BigInt(body.amount), sourceReference: body.sourceReference, idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post("allocations/:allocationId/losses")
  public loss(@Param("organizationId") organizationId: string, @Param("allocationId") allocationId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolLossDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.loss"); return this.execute(request, key, csrf, body, response!, () => this.pools.loss({ managerOrganizationId: organizationId, actorUserId: request.session!.userId, allocationId, amount: BigInt(body.amount), rationale: body.rationale, idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post(":poolId/valuations")
  public valuation(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: Record<string, never>, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.value"); return this.execute(request, key, csrf, body, response!, () => this.pools.publishValuation({ managerOrganizationId: organizationId, actorUserId: request.session!.userId, poolId, idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  @Post(":poolId/state")
  public state(@Param("organizationId") organizationId: string, @Param("poolId") poolId: string, @Req() request: AuthenticatedRequest, @Body() body: PoolStateDto, @Headers("idempotency-key") key?: string, @Headers("x-csrf-token") csrf?: string, @Headers("x-correlation-id") correlationId?: string, @Res({ passthrough: true }) response?: { header(name: string, value: string): void }) {
    this.permission(request, "pool.manage"); return this.execute(request, key, csrf, body, response!, () => this.pools.changeState({ managerOrganizationId: organizationId, actorUserId: request.session!.userId, poolId, expectedVersion: body.expectedVersion, state: body.state, idempotencyKey: key!, requestHash: this.hash(body), correlationId: correlationId ?? key! }));
  }

  private async execute(request: AuthenticatedRequest, key: string | undefined, csrf: string | undefined, body: object, response: { header(name: string, value: string): void }, action: () => Promise<{ replayed: boolean } & Record<string, unknown>>) {
    this.headers(key, csrf); void request; void body;
    try { const result = await action(); response.header("idempotency-replayed", result.replayed ? "true" : "false"); const { replayed: _replayed, ...payload } = result; return payload; }
    catch (error) { if (!(error instanceof LiquidityPoolError)) throw error; if (["POOL_NOT_FOUND", "HOLDING_NOT_FOUND", "WITHDRAWAL_NOT_FOUND", "ALLOCATION_NOT_FOUND"].includes(error.code)) throw new NotFoundException({ code: error.code }); throw new ConflictException({ code: error.code }); }
  }
  private permission(request: AuthenticatedRequest, permission: string) { if (!request.session!.permissions.includes(permission)) throw new ForbiddenException({ code: "ACTION_NOT_PERMITTED" }); }
  private headers(key?: string, csrf?: string) { if (!key) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428); if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" }); }
  private hash(value: object) { return createHash("sha256").update(JSON.stringify(value)).digest(); }
}
