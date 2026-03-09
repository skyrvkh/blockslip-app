import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  FundingRepository,
  migrateDatabase,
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
const funderAuth = `Bearer sandbox:${sandboxIds.funderUserId}`;
const sellerAuth = `Bearer sandbox:${sandboxIds.sellerUserId}`;

describe("durable sandbox funding lifecycle", () => {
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

  async function acceptedFixture() {
    const created = await app.inject({
      method: "POST",
      url: `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        data: {
          buyerId: sandboxIds.buyerId,
          invoiceReference: `FUND-${randomUUID()}`,
          issueDate: "2030-01-01",
          dueDate: "2030-02-01",
          assetContract: sandboxIds.usdcAssetContract,
          amountBaseUnits: "10000000000",
        },
      },
    });
    expect(created.statusCode).toBe(201);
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
      `INSERT INTO finance.financing_offers(id,organization_id,invoice_id,funder_organization_id,funder_user_id,asset_contract,invoice_amount_snapshot,advance_amount,funder_repayment_amount,platform_fee_amount,seller_residual_amount,terms_commitment,disclosure_version,expires_at,state,accepted_at,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,10000000000,8000000000,9000000000,200000000,800000000,$7,'sandbox-financing-disclosure-v1',clock_timestamp()+interval '1 day','accepted',clock_timestamp(),clock_timestamp(),clock_timestamp())`,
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
    return { invoiceId, offerId };
  }

  it("prepares, authorizes, recovers unknown outcome, indexes, and reconciles once", async () => {
    const { invoiceId, offerId } = await acceptedFixture();
    const base = `/v1/organizations/${sandboxIds.funderOrganizationId}/funding`;
    const context = await app.inject({
      method: "GET",
      url: `${base}/invoices/${invoiceId}/advance-context`,
      headers: { authorization: funderAuth },
    });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({
      adapter: "deterministic_sandbox_ledger",
      invoice: { version: 6 },
      offer: { id: offerId, advanceAmount: "8000000000" },
      readiness: { state: "ready" },
      contract: { atomicFunction: "fund_and_advance" },
      intent: null,
    });
    const prepareCommand = {
      expectedInvoiceVersion: 6,
      expectedOfferVersion: 1,
      disclosureAccepted: true,
      disclosureVersion: "sandbox-funding-disclosure-v1",
    };
    const prepareKey = randomUUID();
    const prepareHeaders = {
      authorization: funderAuth,
      "x-csrf-token": "sandbox-csrf",
      "idempotency-key": prepareKey,
      "content-type": "application/json",
    };
    const prepared = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/advance-intents`,
      headers: prepareHeaders,
      payload: prepareCommand,
    });
    const replay = await app.inject({
      method: "POST",
      url: `${base}/invoices/${invoiceId}/advance-intents`,
      headers: prepareHeaders,
      payload: prepareCommand,
    });
    expect(prepared.statusCode, prepared.body).toBe(201);
    expect(replay.headers["idempotency-replayed"]).toBe("true");
    expect(replay.json()).toEqual(prepared.json());
    expect(prepared.json()).toMatchObject({
      intent: { state: "prepared", version: 1 },
      invoice: { state: "offer_accepted", version: 6 },
    });
    const intentId = prepared.json().intent.id as string;
    const authorized = await app.inject({
      method: "POST",
      url: `${base}/advance-intents/${intentId}/authorizations`,
      headers: {
        authorization: funderAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: { expectedVersion: 1, walletAuthorizationConfirmed: true },
    });
    expect(authorized.statusCode).toBe(202);
    expect(authorized.json().intent).toMatchObject({
      state: "signed",
      version: 2,
    });
    const repository = new FundingRepository(pool);
    await expect(
      repository.processNext("unknown", intentId),
    ).resolves.toMatchObject({
      intentId,
      state: "outcome_unknown",
    });
    expect(
      (
        await pool.query("SELECT state FROM invoice.invoices WHERE id=$1", [
          invoiceId,
        ])
      ).rows[0].state,
    ).toBe("offer_accepted");
    await expect(
      repository.processNext("confirmed", intentId),
    ).resolves.toMatchObject({
      intentId,
      state: "reconciled",
    });
    const records = await pool.query(
      `SELECT i.state invoice_state,t.state intent_state,t.transaction_hash,(SELECT count(*) FROM accounting.ledger_events WHERE transaction_hash=t.transaction_hash)::int ledger_events,(SELECT count(*) FROM accounting.journal_entries WHERE transaction_hash=t.transaction_hash)::int journals,(SELECT state FROM finance.exposure_reservations WHERE offer_id=$2) exposure_state FROM invoice.invoices i JOIN stellar.transaction_intents t ON t.invoice_id=i.id WHERE i.id=$1`,
      [invoiceId, offerId],
    );
    expect(records.rows[0]).toMatchObject({
      invoice_state: "advanced",
      intent_state: "reconciled",
      transaction_hash: expect.stringMatching(/^[a-f0-9]{64}$/),
      ledger_events: 1,
      journals: 4,
      exposure_state: "funded",
    });
    expect(
      (await repository.processNext("confirmed", intentId)).processed,
    ).toBe(false);
    const finalContext = await app.inject({
      method: "GET",
      url: `${base}/invoices/${invoiceId}/advance-context`,
      headers: { authorization: funderAuth },
    });
    expect(finalContext.json()).toMatchObject({
      invoice: { state: "advanced", version: 7 },
      intent: {
        state: "reconciled",
        transactionHash: records.rows[0].transaction_hash,
      },
    });
  });
});
