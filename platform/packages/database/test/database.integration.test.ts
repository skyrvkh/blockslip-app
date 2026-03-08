import { createHash, randomUUID } from "node:crypto";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { InvoiceRepository, migrateDatabase, sandboxIds, seedSandbox } from "../src/index.js";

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
});
