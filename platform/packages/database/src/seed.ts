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
  funderWalletBindingId: "70000000-0000-4000-8000-000000000002",
  funderMandateId: "90000000-0000-4000-8000-000000000001",
  buyerOrganizationId: "10000000-0000-4000-8000-000000000004",
  buyerUserId: "20000000-0000-4000-8000-000000000004",
  buyerWalletBindingId: "70000000-0000-4000-8000-000000000003",
  platformOrganizationId: "10000000-0000-4000-8000-000000000005",
});

export async function seedSandbox(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    await pool.query(`INSERT INTO platform.organizations(id, display_name) VALUES
      ($1, 'Harborlight Studio (Fictional)'), ($2, 'Northstar Capital (Fictional)'), ($3, 'Clearview Verification (Fictional)'), ($4, 'Aurora Retail (Fictional)'), ($5, 'Blockslips Treasury (Fictional)') ON CONFLICT (id) DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.funderOrganizationId, sandboxIds.verifierOrganizationId,sandboxIds.buyerOrganizationId,sandboxIds.platformOrganizationId]);
    await pool.query(`INSERT INTO platform.users(id, display_name) VALUES
      ($1, 'Mara Seller'), ($2, 'Felix Funder'), ($3, 'Vera Verifier'), ($4, 'Bianca Buyer') ON CONFLICT (id) DO NOTHING`, [sandboxIds.sellerUserId, sandboxIds.funderUserId, sandboxIds.verifierUserId,sandboxIds.buyerUserId]);
    await pool.query(`INSERT INTO platform.organization_memberships(organization_id,user_id,role) VALUES
      ($1,$2,'seller_member'), ($3,$4,'funder_member'), ($5,$6,'verifier'), ($7,$8,'buyer_representative') ON CONFLICT DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.sellerUserId, sandboxIds.funderOrganizationId, sandboxIds.funderUserId,sandboxIds.verifierOrganizationId,sandboxIds.verifierUserId,sandboxIds.buyerOrganizationId,sandboxIds.buyerUserId]);
    await pool.query("INSERT INTO platform.buyers(id,organization_id,display_label,eligible,debtor_organization_id) VALUES($1,$2,'Aurora Retail (Fictional)',true,$3) ON CONFLICT(id) DO UPDATE SET debtor_organization_id=EXCLUDED.debtor_organization_id", [sandboxIds.buyerId,sandboxIds.sellerOrganizationId,sandboxIds.buyerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.sellerWalletBindingId,sandboxIds.sellerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBC','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.funderWalletBindingId,sandboxIds.funderOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCK','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.buyerWalletBindingId,sandboxIds.buyerOrganizationId]);
    await pool.query("INSERT INTO finance.funder_mandates(id,funder_organization_id,asset_contract,maximum_single_advance,maximum_total_exposure,maximum_tenor_days,status) VALUES($1,$2,$3,100000000000,500000000000,90,'active') ON CONFLICT(funder_organization_id,asset_contract) DO UPDATE SET status='active',maximum_single_advance=EXCLUDED.maximum_single_advance,maximum_total_exposure=EXCLUDED.maximum_total_exposure,maximum_tenor_days=EXCLUDED.maximum_tenor_days,updated_at=clock_timestamp()", [sandboxIds.funderMandateId,sandboxIds.funderOrganizationId,sandboxIds.usdcAssetContract]);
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
