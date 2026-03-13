import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { migrateDatabase, OfferRepository, sandboxIds, seedSandbox } from "@blockslips/database";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const sellerAuth = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const funderAuth = `Bearer sandbox:${sandboxIds.funderUserId}`;
const funderBase = `/v1/organizations/${sandboxIds.funderOrganizationId}/funding/opportunities`;
const sellerBase = `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`;
describe("exact financing offers and exposure reservation", () => {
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
  async function verifiedInvoice() {
    const created = await app.inject({
      method: "POST",
      url: sellerBase,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        data: {
          buyerId: sandboxIds.buyerId,
          invoiceReference: `OFFER-${randomUUID()}`,
          issueDate: "2030-01-01",
          dueDate: "2030-02-01",
          assetContract: sandboxIds.usdcAssetContract,
          amountBaseUnits: "10000000000",
        },
      },
    });
    expect(created.statusCode).toBe(201);
    const invoiceId = created.json().invoice.id as string;
    await pool.query(
      "UPDATE invoice.invoices SET state='verified',version=4,submitted_at=clock_timestamp(),submitted_by_user_id=$2,updated_at=clock_timestamp() WHERE id=$1",
      [invoiceId, sandboxIds.sellerUserId],
    );
    return invoiceId;
  }
  function canonical(version: number) {
    return {
      expectedInvoiceVersion: version,
      advanceAmount: "8000000000",
      funderRepaymentAmount: "9000000000",
      platformFeeAmount: "200000000",
      expiresAt: new Date(Date.now() + 24 * 60 * 60_000).toISOString(),
      disclosureAccepted: true,
      disclosureVersion: "sandbox-financing-disclosure-v1",
    };
  }
  it("discovers, creates, compares, accepts, reserves, and replays canonical terms", async () => {
    const invoiceId = await verifiedInvoice();
    const queue = await app.inject({
      method: "GET",
      url: funderBase,
      headers: { authorization: funderAuth },
    });
    expect(queue.statusCode).toBe(200);
    expect(queue.json()).toMatchObject({
      items: expect.arrayContaining([
            expect.objectContaining({
              invoiceId,
              amount: expect.objectContaining({ baseUnits: "10000000000" }),
        }),
      ]),
      summary: { availableExposureBaseUnits: expect.any(String) },
    });
    const context = await app.inject({
      method: "GET",
      url: `${funderBase}/${invoiceId}`,
      headers: { authorization: funderAuth },
    });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({
      opportunity: { invoiceVersion: 4 },
      mandate: { maximumSingleAdvance: "100000000000" },
      disclosure: { version: "sandbox-financing-disclosure-v1" },
    });
    const command = canonical(4);
    const key = randomUUID();
    const headers = {
      authorization: funderAuth,
      "x-csrf-token": "sandbox-csrf",
      "idempotency-key": key,
      "content-type": "application/json",
    };
    const created = await app.inject({
      method: "POST",
      url: `${funderBase}/${invoiceId}/offers`,
      headers,
      payload: command,
    });
    const replay = await app.inject({
      method: "POST",
      url: `${funderBase}/${invoiceId}/offers`,
      headers,
      payload: command,
    });
    expect(created.statusCode).toBe(201);
    expect(replay.headers["idempotency-replayed"]).toBe("true");
    expect(created.json()).toEqual(replay.json());
    expect(created.json()).toMatchObject({
      offer: { state: "active", version: 1 },
      invoice: { state: "offer_made", version: 5 },
    });
    const offerId = created.json().offer.id as string;
    const comparison = await app.inject({
      method: "GET",
      url: `${sellerBase}/${invoiceId}/offers`,
      headers: { authorization: sellerAuth },
    });
    expect(comparison.statusCode).toBe(200);
    const offer = comparison
      .json()
      .offers.find((item: { id: string }) => item.id === offerId);
    expect(offer).toMatchObject({
      advanceAmount: "8000000000",
      funderRepaymentAmount: "9000000000",
      platformFeeAmount: "200000000",
      sellerResidualAmount: "800000000",
      state: "active",
    });
    const acceptCommand = {
      expectedInvoiceVersion: 5,
      expectedOfferVersion: 1,
      termsCommitment: offer.termsCommitment,
      disclosureAccepted: true,
      disclosureVersion: "sandbox-financing-disclosure-v1",
    };
    const accepted = await app.inject({
      method: "POST",
      url: `${sellerBase}/${invoiceId}/offers/${offerId}/acceptance`,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: acceptCommand,
    });
    expect(accepted.statusCode).toBe(200);
    expect(accepted.json()).toMatchObject({
      offer: { state: "accepted", version: 2 },
      invoice: { state: "offer_accepted", version: 6 },
    });
    const records = await pool.query(
      `SELECT (SELECT count(*) FROM finance.exposure_reservations WHERE offer_id=$1 AND amount=8000000000 AND state='reserved')::int reservations,(SELECT count(*) FROM platform.audit_events WHERE aggregate_id=$1)::int audits,(SELECT count(*) FROM platform.outbox WHERE aggregate_id=$1)::int outbox`,
      [offerId],
    );
    expect(records.rows[0]).toEqual({ reservations: 1, audits: 2, outbox: 2 });
    const mismatch = await app.inject({
      method: "POST",
      url: `${funderBase}/${invoiceId}/offers`,
      headers,
      payload: { ...command, advanceAmount: "7000000000" },
    });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().code).toBe("IDEMPOTENCY_KEY_REUSE");
  });
  it("rejects negative-residual terms, expired acceptance, and unauthorized actors", async () => {
    const invalidId = await verifiedInvoice();
    const invalid = await app.inject({
      method: "POST",
      url: `${funderBase}/${invalidId}/offers`,
      headers: {
        authorization: funderAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        ...canonical(4),
        funderRepaymentAmount: "9900000000",
        platformFeeAmount: "200000000",
      },
    });
    expect(invalid.statusCode).toBe(422);
    expect(invalid.json().code).toBe("TERMS_INVALID");
    const invoiceId = await verifiedInvoice();
    const created = await app.inject({
      method: "POST",
      url: `${funderBase}/${invoiceId}/offers`,
      headers: {
        authorization: funderAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: canonical(4),
    });
    const offerId = created.json().offer.id;
    await pool.query(
      "UPDATE finance.financing_offers SET expires_at=clock_timestamp()-interval '1 minute' WHERE id=$1",
      [offerId],
    );
    const comparison = await app.inject({
      method: "GET",
      url: `${sellerBase}/${invoiceId}/offers`,
      headers: { authorization: sellerAuth },
    });
    const offer = comparison.json().offers[0];
    const expired = await app.inject({
      method: "POST",
      url: `${sellerBase}/${invoiceId}/offers/${offerId}/acceptance`,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        expectedInvoiceVersion: 5,
        expectedOfferVersion: 1,
        termsCommitment: offer.termsCommitment,
        disclosureAccepted: true,
        disclosureVersion: "sandbox-financing-disclosure-v1",
      },
    });
    expect(expired.statusCode).toBe(409);
    expect(expired.json().code).toBe("OFFER_EXPIRED");
    expect((await new OfferRepository(pool).expireDue()).expired).toBeGreaterThanOrEqual(1);
    expect((await pool.query("SELECT state FROM finance.financing_offers WHERE id=$1",[offerId])).rows[0].state).toBe("expired");
    expect((await pool.query("SELECT state FROM invoice.invoices WHERE id=$1",[invoiceId])).rows[0].state).toBe("verified");
    const sellerOpportunity = await app.inject({
      method: "GET",
      url: `/v1/organizations/${sandboxIds.sellerOrganizationId}/funding/opportunities`,
      headers: { authorization: sellerAuth },
    });
    expect(sellerOpportunity.statusCode).toBe(403);
  });
});
