import { createHash } from "node:crypto";
import { Pool } from "pg";
import { InvoiceRepository } from "./invoice-repository.js";

export const sandboxIds = Object.freeze({
  sellerOrganizationId: "10000000-0000-4000-8000-000000000001",
  funderOrganizationId: "10000000-0000-4000-8000-000000000002",
  sellerUserId: "20000000-0000-4000-8000-000000000001",
  funderUserId: "20000000-0000-4000-8000-000000000002",
  buyerId: "30000000-0000-4000-8000-000000000001",
  usdcAssetContract: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
  sellerWalletBindingId: "70000000-0000-4000-8000-000000000001",
  verifierOrganizationId: "10000000-0000-4000-8000-000000000003",
  verifierUserId: "20000000-0000-4000-8000-000000000003",
});

export async function seedSandbox(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`INSERT INTO platform.organizations(id, display_name) VALUES
      ($1, 'Harborlight Studio (Fictional)'), ($2, 'Northstar Capital (Fictional)'), ($3, 'Clearview Verification (Fictional)') ON CONFLICT (id) DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.funderOrganizationId, sandboxIds.verifierOrganizationId]);
    await pool.query(`INSERT INTO platform.users(id, display_name) VALUES
      ($1, 'Mara Seller'), ($2, 'Felix Funder'), ($3, 'Vera Verifier') ON CONFLICT (id) DO NOTHING`, [sandboxIds.sellerUserId, sandboxIds.funderUserId, sandboxIds.verifierUserId]);
    await pool.query(`INSERT INTO platform.organization_memberships(organization_id,user_id,role) VALUES
      ($1,$2,'seller_member'), ($3,$4,'funder_member'), ($5,$6,'verifier') ON CONFLICT DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.sellerUserId, sandboxIds.funderOrganizationId, sandboxIds.funderUserId,sandboxIds.verifierOrganizationId,sandboxIds.verifierUserId]);
    await pool.query("INSERT INTO platform.buyers(id,organization_id,display_label,eligible) VALUES($1,$2,'Aurora Retail (Fictional)',true) ON CONFLICT(id) DO NOTHING", [sandboxIds.buyerId,sandboxIds.sellerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.sellerWalletBindingId,sandboxIds.sellerOrganizationId]);
    const existing = await pool.query("SELECT id FROM invoice.invoices WHERE organization_id = $1 AND invoice_number = 'INV-1000-DEMO'", [sandboxIds.sellerOrganizationId]);
    if (!existing.rowCount) {
      const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
      await new InvoiceRepository(pool).createDraft({
        organizationId: sandboxIds.sellerOrganizationId,
        sellerUserId: sandboxIds.sellerUserId,
        buyerId: sandboxIds.buyerId,
        invoiceNumber: "INV-1000-DEMO",
        buyerHash: digest("fictional-buyer"),
        documentHash: digest("simulated-invoice-pdf-v1"),
        metadataHash: digest("canonical-demo-metadata-v1"),
        assetCode: "USDC",
        assetContract: sandboxIds.usdcAssetContract,
        assetDecimals: 7,
        invoiceAmount: 10_000_000_000n,
        issueDate: "2030-01-01",
        dueAt: new Date("2030-02-01T00:00:00.000Z"),
      });
    }
  } finally {
    await pool.end();
  }
}
