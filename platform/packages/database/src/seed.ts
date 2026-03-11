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
  complianceOrganizationId: "10000000-0000-4000-8000-000000000006",
  complianceUserId: "20000000-0000-4000-8000-000000000005",
  operationsOrganizationId: "10000000-0000-4000-8000-000000000007",
  operationsUserId: "20000000-0000-4000-8000-000000000006",
  operationsApproverUserId: "20000000-0000-4000-8000-000000000007",
  communityFunderOrganizationId: "10000000-0000-4000-8000-000000000008",
  communityFunderUserId: "20000000-0000-4000-8000-000000000008",
  communityFunderWalletBindingId: "70000000-0000-4000-8000-000000000004",
  communityFunderMandateId: "90000000-0000-4000-8000-000000000002",
  sandboxPoolId: "b0000000-0000-4000-8000-000000000001",
});

export async function seedSandbox(connectionString: string): Promise<void> {
  const pool = new Pool({ connectionString });
  try {
    const digest = (value: string): Buffer => createHash("sha256").update(value).digest();
    await pool.query(`INSERT INTO platform.organizations(id, display_name) VALUES
      ($1, 'Harborlight Studio (Fictional)'), ($2, 'Northstar Capital (Fictional)'), ($3, 'Clearview Verification (Fictional)'), ($4, 'Aurora Retail (Fictional)'), ($5, 'Blockslips Treasury (Fictional)'), ($6, 'Blockslips Compliance (Fictional)'), ($7, 'Blockslips Finance Operations (Fictional)'), ($8, 'Bayanihan Community Fund (Fictional)') ON CONFLICT (id) DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.funderOrganizationId, sandboxIds.verifierOrganizationId,sandboxIds.buyerOrganizationId,sandboxIds.platformOrganizationId,sandboxIds.complianceOrganizationId,sandboxIds.operationsOrganizationId,sandboxIds.communityFunderOrganizationId]);
    await pool.query(`INSERT INTO platform.users(id, display_name) VALUES
      ($1, 'Mara Seller'), ($2, 'Felix Funder'), ($3, 'Vera Verifier'), ($4, 'Bianca Buyer'), ($5, 'Casey Compliance'), ($6, 'Riley Reconciliation'), ($7, 'Avery Approver'), ($8, 'Cora Community Lender') ON CONFLICT (id) DO NOTHING`, [sandboxIds.sellerUserId, sandboxIds.funderUserId, sandboxIds.verifierUserId,sandboxIds.buyerUserId,sandboxIds.complianceUserId,sandboxIds.operationsUserId,sandboxIds.operationsApproverUserId,sandboxIds.communityFunderUserId]);
    await pool.query(`INSERT INTO platform.organization_memberships(organization_id,user_id,role) VALUES
      ($1,$2,'seller_member'), ($3,$4,'funder_member'), ($5,$6,'verifier'), ($7,$8,'buyer_representative'), ($9,$10,'compliance_officer'), ($11,$12,'finance_operator'), ($11,$13,'finance_operator'), ($14,$15,'funder_member') ON CONFLICT DO NOTHING`,
      [sandboxIds.sellerOrganizationId, sandboxIds.sellerUserId, sandboxIds.funderOrganizationId, sandboxIds.funderUserId,sandboxIds.verifierOrganizationId,sandboxIds.verifierUserId,sandboxIds.buyerOrganizationId,sandboxIds.buyerUserId,sandboxIds.complianceOrganizationId,sandboxIds.complianceUserId,sandboxIds.operationsOrganizationId,sandboxIds.operationsUserId,sandboxIds.operationsApproverUserId,sandboxIds.communityFunderOrganizationId,sandboxIds.communityFunderUserId]);
    await pool.query("INSERT INTO platform.buyers(id,organization_id,display_label,eligible,debtor_organization_id) VALUES($1,$2,'Aurora Retail (Fictional)',true,$3) ON CONFLICT(id) DO UPDATE SET debtor_organization_id=EXCLUDED.debtor_organization_id", [sandboxIds.buyerId,sandboxIds.sellerOrganizationId,sandboxIds.buyerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.sellerWalletBindingId,sandboxIds.sellerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBC','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.funderWalletBindingId,sandboxIds.funderOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCK','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.buyerWalletBindingId,sandboxIds.buyerOrganizationId]);
    await pool.query("INSERT INTO platform.wallet_bindings(id,organization_id,network,public_address,status) VALUES($1,$2,'testnet','GDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD','active') ON CONFLICT(organization_id,network) DO UPDATE SET status='active'", [sandboxIds.communityFunderWalletBindingId,sandboxIds.communityFunderOrganizationId]);
    await pool.query("INSERT INTO finance.funder_mandates(id,funder_organization_id,asset_contract,maximum_single_advance,maximum_total_exposure,maximum_tenor_days,status) VALUES($1,$2,$3,100000000000,500000000000,90,'active') ON CONFLICT(funder_organization_id,asset_contract) DO UPDATE SET status='active',maximum_single_advance=EXCLUDED.maximum_single_advance,maximum_total_exposure=EXCLUDED.maximum_total_exposure,maximum_tenor_days=EXCLUDED.maximum_tenor_days,updated_at=clock_timestamp()", [sandboxIds.funderMandateId,sandboxIds.funderOrganizationId,sandboxIds.usdcAssetContract]);
    await pool.query("INSERT INTO finance.funder_mandates(id,funder_organization_id,asset_contract,maximum_single_advance,maximum_total_exposure,maximum_tenor_days,status) VALUES($1,$2,$3,50000000000,250000000000,90,'active') ON CONFLICT(funder_organization_id,asset_contract) DO UPDATE SET status='active',updated_at=clock_timestamp()", [sandboxIds.communityFunderMandateId,sandboxIds.communityFunderOrganizationId,sandboxIds.usdcAssetContract]);
    for (const [organizationId, label] of [
      [sandboxIds.sellerOrganizationId, "harborlight"],
      [sandboxIds.funderOrganizationId, "northstar"],
      [sandboxIds.verifierOrganizationId, "clearview"],
      [sandboxIds.buyerOrganizationId, "aurora"],
      [sandboxIds.communityFunderOrganizationId, "bayanihan"],
    ] as const) {
      await pool.query(
        "INSERT INTO compliance.business_profiles(organization_id,legal_name_hash,registration_hash,jurisdiction,state,risk_tier,policy_version,last_reviewed_at,next_review_at) VALUES($1,$2,$3,'PH','approved','low','sandbox-kyb-v1',clock_timestamp(),clock_timestamp()+interval '1 year') ON CONFLICT(organization_id) DO NOTHING",
        [organizationId,digest(`fictional-legal-name:${label}`),digest(`fictional-registration:${label}`)],
      );
    }
    await pool.query(
      "INSERT INTO compliance.beneficial_owners(id,organization_id,subject_hash,ownership_basis_points,verification_state) VALUES($1,$2,$3,10000,'verified') ON CONFLICT(organization_id,subject_hash) DO NOTHING",
      ["a0000000-0000-4000-8000-000000000001",sandboxIds.sellerOrganizationId,digest("fictional-owner:harborlight")],
    );
    await pool.query(
      `INSERT INTO compliance.qualifications(id,subject_organization_id,qualification,state,policy_version,approved_by_user_id,effective_at,expires_at,updated_at) VALUES
       ($1,$2,'funder','active','sandbox-qualification-v1',$3,clock_timestamp(),clock_timestamp()+interval '1 year',clock_timestamp()),
       ($4,$5,'verifier','active','sandbox-qualification-v1',$3,clock_timestamp(),clock_timestamp()+interval '1 year',clock_timestamp()),
       ($6,$7,'funder','active','sandbox-qualification-v1',$3,clock_timestamp(),clock_timestamp()+interval '1 year',clock_timestamp())
       ON CONFLICT(subject_organization_id,qualification) DO UPDATE SET state='active',expires_at=EXCLUDED.expires_at,updated_at=clock_timestamp()`,
      ["a0000000-0000-4000-8000-000000000002",sandboxIds.funderOrganizationId,sandboxIds.complianceUserId,"a0000000-0000-4000-8000-000000000003",sandboxIds.verifierOrganizationId,"a0000000-0000-4000-8000-000000000004",sandboxIds.communityFunderOrganizationId],
    );
    await pool.query("INSERT INTO liquidity.funding_pools(id,manager_organization_id,display_name,asset_code,asset_contract,state,policy_version,contract_version,share_scale,reserve_bps,minimum_liquidity_bps,maximum_concentration_bps,created_at,updated_at) VALUES($1,$2,'Blockslips Community Receivables Pool (Fictional)','USDC',$3,'active','sandbox-pool-policy-v1','sandbox-pool-contract-v1',10000000,200,500,6000,clock_timestamp(),clock_timestamp()) ON CONFLICT(id) DO NOTHING",[sandboxIds.sandboxPoolId,sandboxIds.operationsOrganizationId,sandboxIds.usdcAssetContract]);
    const existing = await pool.query("SELECT id FROM invoice.invoices WHERE organization_id = $1 AND invoice_number = 'INV-1000-DEMO'", [sandboxIds.sellerOrganizationId]);
    if (!existing.rowCount) {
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
