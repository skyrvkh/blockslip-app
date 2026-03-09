import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  FundingRepository,
  migrateDatabase,
  RepaymentRepository,
  sandboxIds,
  seedSandbox,
} from "@blockslips/database";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const sellerAuth = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const funderAuth = `Bearer sandbox:${sandboxIds.funderUserId}`;
const buyerAuth = `Bearer sandbox:${sandboxIds.buyerUserId}`;

describe("exact sandbox repayment and servicing lifecycle", () => {
  let app: NestFastifyApplication;
  let pool: Pool;

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await seedSandbox(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    app = await createBlockslipsApp(
      loadRuntimeConfig({ NODE_ENV: "test", DATABASE_URL: databaseUrl }),
    );
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
  });

  async function advancedFixture() {
    const created = await app.inject({
      method: "POST",
      url: `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`,
      headers: commandHeaders(sellerAuth),
      payload: {
        data: {
          buyerId: sandboxIds.buyerId,
          invoiceReference: `REPAY-${randomUUID()}`,
          issueDate: "2030-01-01",
          dueDate: "2030-02-01",
          assetContract: sandboxIds.usdcAssetContract,
          amountBaseUnits: "10000000000",
        },
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const invoiceId = created.json().invoice.id as string;
    const offerId = randomUUID();
    await pool.query(
      "UPDATE invoice.invoices SET state='offer_accepted',version=6,document_hash=$3,metadata_hash=$4,submitted_at=clock_timestamp(),submitted_by_user_id=$2,updated_at=clock_timestamp() WHERE id=$1",
      [
        invoiceId,
        sandboxIds.sellerUserId,
        createHash("sha256").update(`${invoiceId}:document`).digest(),
        createHash("sha256").update(`${invoiceId}:metadata`).digest(),
      ],
    );
    await pool.query(
      `INSERT INTO finance.financing_offers(id,organization_id,invoice_id,funder_organization_id,funder_user_id,asset_contract,invoice_amount_snapshot,advance_amount,funder_repayment_amount,platform_fee_amount,seller_residual_amount,terms_commitment,disclosure_version,expires_at,state,accepted_at,created_at,updated_at)
       VALUES($1,$2,$3,$4,$5,$6,10000000000,8000000000,9000000000,200000000,800000000,$7,'sandbox-financing-disclosure-v1',clock_timestamp()+interval '1 day','accepted',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
      [
        offerId,
        sandboxIds.sellerOrganizationId,
        invoiceId,
        sandboxIds.funderOrganizationId,
        sandboxIds.funderUserId,
        sandboxIds.usdcAssetContract,
        createHash("sha256").update(offerId).digest(),
      ],
    );
    await pool.query(
      "INSERT INTO finance.exposure_reservations(id,funder_organization_id,invoice_id,offer_id,asset_contract,amount,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,8000000000,'reserved',clock_timestamp(),clock_timestamp())",
      [
        randomUUID(),
        sandboxIds.funderOrganizationId,
        invoiceId,
        offerId,
        sandboxIds.usdcAssetContract,
      ],
    );

    const base = `/v1/organizations/${sandboxIds.funderOrganizationId}/funding`;
    const prepared = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/advance-intents`,
      headers: commandHeaders(funderAuth),
      payload: {
        expectedInvoiceVersion: 6,
        expectedOfferVersion: 1,
        disclosureAccepted: true,
        disclosureVersion: "sandbox-funding-disclosure-v1",
      },
    });
    expect(prepared.statusCode, prepared.body).toBe(201);
    const intentId = prepared.json().intent.id as string;
    const authorized = await app.inject({
      method: "POST",
      url: `${base}/advance-intents/${intentId}/authorizations`,
      headers: commandHeaders(funderAuth),
      payload: { expectedVersion: 1, walletAuthorizationConfirmed: true },
    });
    expect(authorized.statusCode, authorized.body).toBe(202);
    await expect(
      new FundingRepository(pool).processNext("confirmed", intentId),
    ).resolves.toMatchObject({ state: "reconciled" });
    return { invoiceId, offerId };
  }

  it("caps payments, recovers unknown outcomes, transitions past due, and settles the exact waterfall", async () => {
    const { invoiceId, offerId } = await advancedFixture();
    const base = `/v1/organizations/${sandboxIds.buyerOrganizationId}/repayments`;
    const contextUrl = `${base}/invoices/${invoiceId}/context`;
    const initial = await app.inject({
      method: "GET",
      url: contextUrl,
      headers: { authorization: buyerAuth },
    });
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.headers["cache-control"]).toBe("private, no-store");
    expect(initial.json()).toMatchObject({
      profile: "sandbox_testnet",
      adapter: "deterministic_sandbox_ledger",
      invoice: { state: "advanced", version: 7 },
      offer: {
        advancePrincipal: "8000000000",
        funderRepayment: "9000000000",
        platformFee: "200000000",
        expectedSellerResidual: "800000000",
      },
      instruction: { state: "issued", network: "testnet" },
      totals: { totalRepaid: "0", outstanding: "10000000000" },
    });

    const hiddenFromAnotherTenant = await app.inject({
      method: "GET",
      url: contextUrl,
      headers: { authorization: sellerAuth },
    });
    expect(hiddenFromAnotherTenant.statusCode).toBe(404);

    const firstCommand = {
      expectedInvoiceVersion: 7,
      requestedAmount: "5000000000",
      disclosureAccepted: true,
      disclosureVersion: "sandbox-repayment-disclosure-v1",
    };
    const firstHeaders = commandHeaders(buyerAuth);
    const first = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/intents`,
      headers: firstHeaders,
      payload: firstCommand,
    });
    const replay = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/intents`,
      headers: firstHeaders,
      payload: firstCommand,
    });
    expect(first.statusCode, first.body).toBe(201);
    expect(replay.headers["idempotency-replayed"]).toBe("true");
    expect(replay.json()).toEqual(first.json());
    const firstRepaymentId = first.json().repayment.id as string;
    const firstAuthorized = await app.inject({
      method: "POST",
      url: `${base}/intents/${firstRepaymentId}/authorizations`,
      headers: commandHeaders(buyerAuth),
      payload: { expectedVersion: 1, walletAuthorizationConfirmed: true },
    });
    expect(firstAuthorized.statusCode, firstAuthorized.body).toBe(202);

    const repayments = new RepaymentRepository(pool);
    await expect(
      repayments.processNext("unknown", firstRepaymentId),
    ).resolves.toMatchObject({ state: "outcome_unknown" });
    expect(
      (
        await pool.query("SELECT state FROM invoice.invoices WHERE id=$1", [
          invoiceId,
        ])
      ).rows[0].state,
    ).toBe("advanced");
    await expect(
      repayments.processNext("confirmed", firstRepaymentId),
    ).resolves.toMatchObject({ state: "reconciled" });

    const partial = await app.inject({
      method: "GET",
      url: contextUrl,
      headers: { authorization: buyerAuth },
    });
    expect(partial.json()).toMatchObject({
      invoice: { state: "partially_repaid", version: 8 },
      totals: {
        totalRepaid: "5000000000",
        outstanding: "5000000000",
        principalPaid: "5000000000",
        financingChargePaid: "0",
        platformFeePaid: "0",
        sellerResidualPaid: "0",
      },
      repayments: [
        {
          id: firstRepaymentId,
          state: "reconciled",
          acceptedAmount: "5000000000",
          principalAmount: "5000000000",
        },
      ],
    });

    await pool.query(
      "UPDATE invoice.invoices SET due_at=clock_timestamp()-interval '1 minute' WHERE id=$1",
      [invoiceId],
    );
    await expect(repayments.markPastDue()).resolves.toEqual({ transitioned: 1 });
    await expect(repayments.markPastDue()).resolves.toEqual({ transitioned: 0 });

    const second = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/intents`,
      headers: commandHeaders(buyerAuth),
      payload: {
        expectedInvoiceVersion: 9,
        requestedAmount: "6000000000",
        disclosureAccepted: true,
        disclosureVersion: "sandbox-repayment-disclosure-v1",
      },
    });
    expect(second.statusCode, second.body).toBe(201);
    const secondRepaymentId = second.json().repayment.id as string;
    const secondAuthorized = await app.inject({
      method: "POST",
      url: `${base}/intents/${secondRepaymentId}/authorizations`,
      headers: commandHeaders(buyerAuth),
      payload: { expectedVersion: 1, walletAuthorizationConfirmed: true },
    });
    expect(secondAuthorized.statusCode, secondAuthorized.body).toBe(202);
    await expect(
      repayments.processNext("confirmed", secondRepaymentId),
    ).resolves.toMatchObject({ state: "reconciled" });

    const settled = await app.inject({
      method: "GET",
      url: contextUrl,
      headers: { authorization: buyerAuth },
    });
    const settledContext = settled.json();
    expect(settledContext).toMatchObject({
      invoice: { state: "settled", version: 11 },
      instruction: { state: "used" },
      totals: {
        totalRepaid: "10000000000",
        outstanding: "0",
        principalPaid: "8000000000",
        financingChargePaid: "1000000000",
        platformFeePaid: "200000000",
        sellerResidualPaid: "800000000",
      },
    });
    expect(settledContext.repayments).toHaveLength(2);
    expect(settledContext.repayments[0]).toMatchObject({
      id: secondRepaymentId,
      requestedAmount: "6000000000",
      acceptedAmount: "5000000000",
      principalAmount: "3000000000",
      financingChargeAmount: "1000000000",
      platformFeeAmount: "200000000",
      sellerResidualAmount: "800000000",
    });

    const evidence = await pool.query(
      `SELECT
        (SELECT state FROM finance.exposure_reservations WHERE offer_id=$2::uuid) exposure_state,
        (SELECT count(*)::int FROM accounting.ledger_events WHERE event_type='repayment_allocated_v1' AND payload->>'invoiceId'=$1::text) repayment_events,
        (SELECT count(*)::int FROM servicing.past_due_transitions WHERE invoice_id=$1::uuid) past_due_transitions,
        (SELECT count(*)::int FROM accounting.journal_entries WHERE transaction_hash IN (SELECT transaction_hash FROM servicing.repayments WHERE invoice_id=$1::uuid)) repayment_journals`,
      [invoiceId, offerId],
    );
    expect(evidence.rows[0]).toEqual({
      exposure_state: "released",
      repayment_events: 2,
      past_due_transitions: 1,
      repayment_journals: 14,
    });
    const variances = await pool.query(
      `SELECT organization_id,sum(debit-credit)::text variance
       FROM accounting.journal_entries
       WHERE transaction_hash IN (SELECT transaction_hash FROM servicing.repayments WHERE invoice_id=$1::uuid)
       GROUP BY organization_id`,
      [invoiceId],
    );
    expect(variances.rows).toHaveLength(4);
    expect(variances.rows.every((row) => row.variance === "0")).toBe(true);
    expect((await repayments.processNext("confirmed", secondRepaymentId)).processed).toBe(false);
  });
});

function commandHeaders(authorization: string) {
  return {
    authorization,
    "x-csrf-token": "sandbox-csrf",
    "idempotency-key": randomUUID(),
    "content-type": "application/json",
  };
}
