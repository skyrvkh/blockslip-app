import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import {
  EvidenceRepository,
  migrateDatabase,
  sandboxIds,
  seedSandbox,
} from "@blockslips/database";
import { PrivateObjectStorage } from "@blockslips/documents";
import { processNext } from "@blockslips/document-worker/processor";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";
const databaseUrl =
  process.env.TEST_DATABASE_URL ??
  "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const sellerAuth = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const verifierAuth = `Bearer sandbox:${sandboxIds.verifierUserId}`;
const sellerInvoices = `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`;
const verifierReviews = `/v1/organizations/${sandboxIds.verifierOrganizationId}/verification/reviews`;
const storageConfig = {
  endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:59000",
  region: "us-east-1",
  accessKeyId: "blockslips",
  secretAccessKey: "blockslips_local_secret",
  bucket: "quarantine",
};
describe("qualified verifier review lifecycle", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await seedSandbox(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    app = await createBlockslipsApp(
      loadRuntimeConfig({
        NODE_ENV: "test",
        DATABASE_URL: databaseUrl,
        S3_ENDPOINT: storageConfig.endpoint,
      }),
    );
  });
  afterAll(async () => {
    await app.close();
    await pool.end();
  });
  async function submittedInvoice() {
    const pdf = Buffer.from(
      `%PDF-1.7\nUnique verifier fixture ${randomUUID()}\n%%EOF`,
    );
    const created = await app.inject({
      method: "POST",
      url: sellerInvoices,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        data: {
          buyerId: sandboxIds.buyerId,
          invoiceReference: `VERIFY-${randomUUID()}`,
          issueDate: "2030-01-01",
          dueDate: "2030-02-01",
          assetContract: sandboxIds.usdcAssetContract,
          amountBaseUnits: "10000000000",
        },
      },
    });
    const invoiceId = created.json().invoice.id;
    const evidenceBase = `${sellerInvoices}/${invoiceId}/evidence`;
    const intent = await app.inject({
      method: "POST",
      url: `${evidenceBase}/upload-intents`,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        expectedInvoiceVersion: 1,
        data: {
          evidenceVersion: 1,
          category: "invoice_pdf",
          displayName: "fictional-verification.pdf",
          declaredMimeType: "application/pdf",
          declaredSizeBytes: pdf.byteLength,
          sha256Hex: createHash("sha256").update(pdf).digest("hex"),
        },
      },
    });
    const upload = intent.json();
    expect(
      (
        await fetch(upload.upload.url, {
          method: "PUT",
          headers: upload.upload.requiredHeaders,
          body: pdf,
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await app.inject({
          method: "POST",
          url: `${evidenceBase}/documents/${upload.document.id}/complete`,
          headers: {
            authorization: sellerAuth,
            "x-csrf-token": "sandbox-csrf",
          },
        })
      ).statusCode,
    ).toBe(202);
    await processNext(
      new EvidenceRepository(pool),
      new PrivateObjectStorage(storageConfig),
      { info: vi.fn(), warn: vi.fn() },
    );
    const context = await app.inject({
      method: "GET",
      url: `${sellerInvoices}/${invoiceId}/submission-context`,
      headers: { authorization: sellerAuth },
    });
    const model = context.json();
    const command = {
      expectedVersion: model.invoice.version,
      data: {
        evidenceVersionId: model.evidence.versionId,
        legalTextVersion: model.attestation.version,
        legalTextCommitment: model.attestation.commitment,
        attestationAccepted: true,
      },
    };
    const submitted = await app.inject({
      method: "POST",
      url: `${sellerInvoices}/${invoiceId}/submissions`,
      headers: {
        authorization: sellerAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "if-match": context.headers.etag!,
        "content-type": "application/json",
      },
      payload: command,
    });
    expect(submitted.statusCode).toBe(202);
    expect(submitted.json().outcome).toBe("submitted");
    return {
      invoiceId,
      reviewId: submitted.json().verificationReview.id as string,
    };
  }
  it("queues, claims, approves, audits, publishes, and replays once", async () => {
    const { invoiceId, reviewId } = await submittedInvoice();
    const queue = await app.inject({
      method: "GET",
      url: verifierReviews,
      headers: { authorization: verifierAuth },
    });
    expect(queue.statusCode).toBe(200);
    expect(queue.json()).toMatchObject({
      profile: "sandbox_testnet",
      items: expect.arrayContaining([
        expect.objectContaining({
          reviewId,
          invoiceId,
          assignment: "unassigned",
          state: "pending",
        }),
      ]),
    });
    const key = randomUUID();
    const headers = {
      authorization: verifierAuth,
      "x-csrf-token": "sandbox-csrf",
      "idempotency-key": key,
      "content-type": "application/json",
    };
    const claim = await app.inject({
      method: "POST",
      url: `${verifierReviews}/${reviewId}/claim`,
      headers,
      payload: { expectedVersion: 1 },
    });
    const replay = await app.inject({
      method: "POST",
      url: `${verifierReviews}/${reviewId}/claim`,
      headers,
      payload: { expectedVersion: 1 },
    });
    expect(claim.statusCode).toBe(201);
    expect(claim.json()).toMatchObject({
      review: { state: "in_review", version: 2 },
      invoice: { state: "submitted" },
    });
    expect(replay.headers["idempotency-replayed"]).toBe("true");
    const context = await app.inject({
      method: "GET",
      url: `${verifierReviews}/${reviewId}`,
      headers: { authorization: verifierAuth },
    });
    expect(context.json()).toMatchObject({
      review: { assignment: "assigned_to_me", state: "in_review", version: 2 },
      permittedActions: { decide: { enabled: true } },
      evidence: { documents: [{ scanStatus: "ready" }] },
    });
    expect(JSON.stringify(context.json())).not.toMatch(
      /canonicalHash|objectKey|commitmentSalt/,
    );
    const decision = await app.inject({
      method: "POST",
      url: `${verifierReviews}/${reviewId}/decisions`,
      headers: { ...headers, "idempotency-key": randomUUID() },
      payload: {
        expectedVersion: 2,
        decision: "approve",
        reasonCode: "evidence_verified",
      },
    });
    expect(decision.statusCode).toBe(201);
    expect(decision.json()).toMatchObject({
      review: { state: "approved", version: 3 },
      invoice: { id: invoiceId, state: "verified", version: 4 },
    });
    const records = await pool.query(
      `SELECT (SELECT count(*) FROM platform.audit_events WHERE aggregate_id=$1 AND event_type IN('verification.review.claimed','verification.review.decisioned'))::int audits,(SELECT count(*) FROM platform.outbox WHERE aggregate_id=$1)::int outbox`,
      [reviewId],
    );
    expect(records.rows[0]).toEqual({ audits: 2, outbox: 2 });
  });
  it("conceals seller-owned reviews from the seller and rejects invalid decisions", async () => {
    const { reviewId } = await submittedInvoice();
    const sellerQueue = await app.inject({
      method: "GET",
      url: `/v1/organizations/${sandboxIds.sellerOrganizationId}/verification/reviews`,
      headers: { authorization: sellerAuth },
    });
    expect(sellerQueue.statusCode).toBe(403);
    const hidden = await app.inject({
      method: "GET",
      url: `${verifierReviews}/${reviewId}`,
      headers: { authorization: sellerAuth },
    });
    expect(hidden.statusCode).toBe(404);
    const invalid = await app.inject({
      method: "POST",
      url: `${verifierReviews}/${reviewId}/decisions`,
      headers: {
        authorization: verifierAuth,
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: {
        expectedVersion: 1,
        decision: "approve",
        reasonCode: "not-a-policy-code",
      },
    });
    expect(invalid.statusCode).toBe(400);
  });
});
