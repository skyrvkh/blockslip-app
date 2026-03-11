import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InvoiceRepository, LiquidityPoolError, LiquidityPoolRepository, migrateDatabase, sandboxIds, seedSandbox } from "../src/index.js";

const connectionString = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";

describe("PostgreSQL persistence foundation", () => {
  let pool: Pool;

  beforeAll(async () => {
    await migrateDatabase(connectionString);
    await seedSandbox(connectionString);
    pool = new Pool({ connectionString });
  });

  afterAll(async () => {
    await pool.end();
  });

  it("applies migrations idempotently and seeds fictional organizations", async () => {
    await migrateDatabase(connectionString);
    const result = await pool.query("SELECT display_name, profile FROM platform.organizations WHERE id = $1", [sandboxIds.sellerOrganizationId]);
    expect(result.rows[0]).toEqual({ display_name: "Harborlight Studio (Fictional)", profile: "sandbox_testnet" });
  });

  it("enforces tenant-scoped invoice reads", async () => {
    const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
    const repository = new InvoiceRepository(pool);
    const invoice = await repository.createDraft({
      organizationId: sandboxIds.sellerOrganizationId,
      sellerUserId: sandboxIds.sellerUserId,
      buyerId: sandboxIds.buyerId,
      invoiceNumber: `TEST-${randomUUID()}`,
      buyerHash: digest("buyer"), documentHash: digest(randomUUID()), metadataHash: digest("metadata"),
      assetCode: "USDC", assetContract: "CDLZFC3SYJYDLYSF5MZ4Y3QF5AQ7VJLH24S6YGX3U5K5YV2N3TESTUSDC",
      assetDecimals: 7, invoiceAmount: 10_000_000_000n, issueDate: "2030-01-01", dueAt: new Date("2030-03-01T00:00:00.000Z"),
    });
    expect((await repository.getById(sandboxIds.sellerOrganizationId, invoice.id))?.invoiceAmount).toBe(10_000_000_000n);
    expect(await repository.getById(sandboxIds.funderOrganizationId, invoice.id)).toBeNull();
  });

  it("rejects invalid document hashes at the database boundary", async () => {
    const repository = new InvoiceRepository(pool);
    await expect(repository.createDraft({
      organizationId: sandboxIds.sellerOrganizationId, sellerUserId: sandboxIds.sellerUserId,
      buyerId: sandboxIds.buyerId,
      invoiceNumber: `BAD-${randomUUID()}`, buyerHash: Buffer.alloc(32), documentHash: Buffer.alloc(4), metadataHash: Buffer.alloc(32),
      assetCode: "USDC", assetContract: "CDLZFC3SYJYDLYSF5MZ4Y3QF5AQ7VJLH24S6YGX3U5K5YV2N3TESTUSDC",
      assetDecimals: 7, invoiceAmount: 1n, issueDate: "2030-01-01", dueAt: new Date("2030-03-01T00:00:00.000Z"),
    })).rejects.toThrow();
  });

  it("keeps pool shares, allocations, reserves, losses, transfers, and withdrawals exact", async () => {
    await pool.query("TRUNCATE liquidity.pool_statements,liquidity.participation_transfers,liquidity.pool_losses,liquidity.pool_valuations,liquidity.withdrawal_requests,liquidity.pool_repayments,liquidity.participations,liquidity.pool_allocations,liquidity.pool_deposits,liquidity.pool_holdings,liquidity.funding_pools CASCADE");
    await seedSandbox(connectionString);
    const repository = new LiquidityPoolRepository(pool);
    const runId = randomUUID();
    const requestHash = (value: string): Buffer => createHash("sha256").update(value).digest();
    const command = (value: string) => ({ idempotencyKey: `${runId}:${value}`, requestHash: requestHash(`${runId}:${value}`), correlationId: `test:${runId}:${value}` });

    await repository.deposit({ organizationId: sandboxIds.funderOrganizationId, actorUserId: sandboxIds.funderUserId, poolId: sandboxIds.sandboxPoolId, amount: 1_000_000_000n, ...command("deposit-a") });
    await repository.deposit({ organizationId: sandboxIds.communityFunderOrganizationId, actorUserId: sandboxIds.communityFunderUserId, poolId: sandboxIds.sandboxPoolId, amount: 500_000_000n, ...command("deposit-b") });
    const replay = await repository.deposit({ organizationId: sandboxIds.communityFunderOrganizationId, actorUserId: sandboxIds.communityFunderUserId, poolId: sandboxIds.sandboxPoolId, amount: 500_000_000n, ...command("deposit-b") });
    expect(replay.replayed).toBe(true);

    const invoiceRepository = new InvoiceRepository(pool);
    const makeVerifiedInvoice = async (amount: bigint) => {
      const id = randomUUID();
      const invoice = await invoiceRepository.createDraft({
        organizationId: sandboxIds.sellerOrganizationId, sellerUserId: sandboxIds.sellerUserId,
        buyerId: sandboxIds.buyerId, invoiceNumber: `POOL-${id}`, buyerHash: requestHash(`buyer:${id}`),
        documentHash: requestHash(`document:${id}`), metadataHash: requestHash(`metadata:${id}`), assetCode: "USDC",
        assetContract: sandboxIds.usdcAssetContract, assetDecimals: 7, invoiceAmount: amount,
        issueDate: "2030-01-01", dueAt: new Date("2030-03-01T00:00:00.000Z"),
      });
      await pool.query("UPDATE invoice.invoices SET state='verified',submitted_at=clock_timestamp() WHERE id=$1", [invoice.id]);
      return invoice.id;
    };

    const firstInvoiceId = await makeVerifiedInvoice(900_000_000n);
    const allocation = await repository.allocate({ managerOrganizationId: sandboxIds.operationsOrganizationId, actorUserId: sandboxIds.operationsUserId, poolId: sandboxIds.sandboxPoolId, invoiceId: firstInvoiceId, advanceAmount: 800_000_000n, expectedRepayment: 900_000_000n, ...command("allocate-a") });
    const participations = await pool.query("SELECT funder_organization_id,funded_amount::text,repayment_claim::text FROM liquidity.participations WHERE allocation_id=$1 ORDER BY funder_organization_id", [allocation.resource.id]);
    expect(participations.rows).toEqual([
      { funder_organization_id: sandboxIds.funderOrganizationId, funded_amount: "533333333", repayment_claim: "600000000" },
      { funder_organization_id: sandboxIds.communityFunderOrganizationId, funded_amount: "266666667", repayment_claim: "300000000" },
    ]);

    await repository.repay({ managerOrganizationId: sandboxIds.operationsOrganizationId, actorUserId: sandboxIds.operationsUserId, allocationId: allocation.resource.id, amount: 900_000_000n, sourceReference: "fictional-buyer-payment-a", ...command("repay-a") });
    let poolRow = await pool.query("SELECT cash_balance::text,receivable_balance::text,reserve_balance::text,total_shares::text FROM liquidity.funding_pools WHERE id=$1", [sandboxIds.sandboxPoolId]);
    expect(poolRow.rows[0]).toEqual({ cash_balance: "1600000000", receivable_balance: "0", reserve_balance: "2000000", total_shares: "1500000000" });

    await repository.deposit({ organizationId: sandboxIds.funderOrganizationId, actorUserId: sandboxIds.funderUserId, poolId: sandboxIds.sandboxPoolId, amount: 100_000_000n, ...command("deposit-dust") });
    const dust = await pool.query("SELECT shares_minted::text,dust_amount::text FROM liquidity.pool_deposits WHERE amount=100000000 ORDER BY created_at DESC LIMIT 1");
    expect(BigInt(dust.rows[0].shares_minted)).toBe(93_867_334n);
    expect(BigInt(dust.rows[0].dust_amount)).toBeGreaterThanOrEqual(0n);

    const secondInvoiceId = await makeVerifiedInvoice(330_000_000n);
    const secondAllocation = await repository.allocate({ managerOrganizationId: sandboxIds.operationsOrganizationId, actorUserId: sandboxIds.operationsUserId, poolId: sandboxIds.sandboxPoolId, invoiceId: secondInvoiceId, advanceAmount: 300_000_000n, expectedRepayment: 330_000_000n, ...command("allocate-b") });
    await repository.loss({ managerOrganizationId: sandboxIds.operationsOrganizationId, actorUserId: sandboxIds.operationsApproverUserId, allocationId: secondAllocation.resource.id, amount: 10_000_000n, rationale: "fictional approved impairment", ...command("loss-b") });
    const loss = await pool.query("SELECT reserve_applied::text,participant_nav_loss::text FROM liquidity.pool_losses WHERE allocation_id=$1", [secondAllocation.resource.id]);
    expect(loss.rows[0]).toEqual({ reserve_applied: "2000000", participant_nav_loss: "8000000" });

    await repository.transfer({ organizationId: sandboxIds.funderOrganizationId, actorUserId: sandboxIds.funderUserId, poolId: sandboxIds.sandboxPoolId, toOrganizationId: sandboxIds.communityFunderOrganizationId, shares: 10_000_000n, ...command("transfer-a") });
    await expect(repository.transfer({ organizationId: sandboxIds.funderOrganizationId, actorUserId: sandboxIds.funderUserId, poolId: sandboxIds.sandboxPoolId, toOrganizationId: sandboxIds.sellerOrganizationId, shares: 1n, ...command("transfer-unqualified") })).rejects.toEqual(expect.objectContaining<Partial<LiquidityPoolError>>({ code: "FUNDER_NOT_QUALIFIED" }));

    await repository.requestWithdrawal({ organizationId: sandboxIds.funderOrganizationId, actorUserId: sandboxIds.funderUserId, poolId: sandboxIds.sandboxPoolId, shares: 900_000_000n, ...command("withdraw-a") });
    await repository.requestWithdrawal({ organizationId: sandboxIds.communityFunderOrganizationId, actorUserId: sandboxIds.communityFunderUserId, poolId: sandboxIds.sandboxPoolId, shares: 100_000_000n, ...command("withdraw-b") });
    const processed = await repository.processWithdrawals(sandboxIds.sandboxPoolId);
    expect(processed.filled + processed.partial).toBeGreaterThan(0);
    const withdrawals = await pool.query("SELECT funder_organization_id,state,shares_filled::text FROM liquidity.withdrawal_requests ORDER BY eligible_at,id");
    expect(BigInt(withdrawals.rows[0].shares_filled)).toBeGreaterThan(0n);
    if (withdrawals.rows[0].state !== "filled") expect(withdrawals.rows[1].shares_filled).toBe("0");
    poolRow = await pool.query("SELECT cash_balance::text,reserve_balance::text,total_shares::text FROM liquidity.funding_pools WHERE id=$1", [sandboxIds.sandboxPoolId]);
    expect(BigInt(poolRow.rows[0].cash_balance)).toBeGreaterThanOrEqual(BigInt(poolRow.rows[0].reserve_balance));
  });
});
