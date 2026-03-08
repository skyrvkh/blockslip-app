import { createHash } from "node:crypto";
import { Pool } from "pg";
import { InvoiceRepository } from "./invoice-repository.js";

export const sandboxIds = Object.freeze({
  sellerOrganizationId: "10000000-0000-4000-8000-000000000001",
  funderOrganizationId: "10000000-0000-4000-8000-000000000002",
  sellerUserId: "20000000-0000-4000-8000-000000000001",
  funderUserId: "20000000-0000-4000-8000-000000000002",
});

export async function seedSandbox(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`INSERT INTO platform.organizations(id, display_name) VALUES
      ($1, 'Harborlight Studio (Fictional)'), ($2, 'Northstar Capital (Fictional)') ON CONFLICT (id) DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.funderOrganizationId]);
    await pool.query(`INSERT INTO platform.users(id, display_name) VALUES
      ($1, 'Mara Seller'), ($2, 'Felix Funder') ON CONFLICT (id) DO NOTHING`, [sandboxIds.sellerUserId, sandboxIds.funderUserId]);
    await pool.query(`INSERT INTO platform.organization_memberships(organization_id,user_id,role) VALUES
      ($1,$2,'seller_member'), ($3,$4,'funder_member') ON CONFLICT DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.sellerUserId, sandboxIds.funderOrganizationId, sandboxIds.funderUserId]);
    const existing = await pool.query("SELECT id FROM invoice.invoices WHERE organization_id = $1 AND invoice_number = 'INV-1000-DEMO'", [sandboxIds.sellerOrganizationId]);
    if (!existing.rowCount) {
      const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
      await new InvoiceRepository(pool).createDraft({
        organizationId: sandboxIds.sellerOrganizationId,
        sellerUserId: sandboxIds.sellerUserId,
        invoiceNumber: "INV-1000-DEMO",
        buyerHash: digest("fictional-buyer"),
        documentHash: digest("simulated-invoice-pdf-v1"),
        metadataHash: digest("canonical-demo-metadata-v1"),
        assetCode: "USDC",
        assetContract: "CDLZFC3SYJYDLYSF5MZ4Y3QF5AQ7VJLH24S6YGX3U5K5YV2N3TESTUSDC",
        invoiceAmount: 10_000_000_000n,
        dueAt: new Date("2030-02-01T00:00:00.000Z"),
      });
    }
  } finally {
    await pool.end();
  }
}
