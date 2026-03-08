import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { EvidenceRepository, migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { PrivateObjectStorage } from "@blockslips/documents";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { processNext } from "@blockslips/document-worker/processor";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const sellerAuthorization = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const sellerInvoices = `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`;
const storageConfig = {
  endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:59000",
  region: "us-east-1",
  accessKeyId: "blockslips",
  secretAccessKey: "blockslips_local_secret",
  bucket: "quarantine",
};

describe("direct evidence upload and asynchronous verification", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let invoiceId: string;
  const pdf = Buffer.from("%PDF-1.7\nBlockslips fictional invoice integration fixture\n%%EOF");

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await seedSandbox(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV: "test", DATABASE_URL: databaseUrl, S3_ENDPOINT: storageConfig.endpoint }));
    const created = await app.inject({
      method: "POST",
      url: sellerInvoices,
      headers: { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": randomUUID(), "content-type": "application/json" },
      payload: { data: { buyerId: sandboxIds.buyerId, invoiceReference: `EVIDENCE-${randomUUID()}`, issueDate: "2030-01-01", dueDate: "2030-02-01", assetContract: sandboxIds.usdcAssetContract, amountBaseUnits: "10000000000" } },
    });
    expect(created.statusCode).toBe(201);
    invoiceId = created.json().invoice.id as string;
  });

  afterAll(async () => { await app.close(); await pool.end(); });

  it("uploads directly to quarantine, processes once, and exposes only safe metadata", async () => {
    const path = `${sellerInvoices}/${invoiceId}/evidence`;
    const idempotencyKey = randomUUID();
    const payload = { expectedInvoiceVersion: 1, data: { evidenceVersion: 1, category: "invoice_pdf", displayName: "fictional-invoice.pdf", declaredMimeType: "application/pdf", declaredSizeBytes: pdf.byteLength, sha256Hex: createHash("sha256").update(pdf).digest("hex") } };
    const headers = { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": idempotencyKey, "content-type": "application/json" };
    const intent = await app.inject({ method: "POST", url: `${path}/upload-intents`, headers, payload });
    expect(intent.statusCode).toBe(201);
    const authorization = intent.json();
    expect(authorization.document).toMatchObject({ category: "invoice_pdf", status: "upload_pending" });
    expect(JSON.stringify(authorization)).not.toMatch(/objectKey|sha256Hex|declaredSha256|commitmentSalt/);

    const replay = await app.inject({ method: "POST", url: `${path}/upload-intents`, headers, payload });
    expect(replay.statusCode).toBe(201);
    expect(replay.headers["idempotent-replay"]).toBe("true");
    expect(replay.json().document.id).toBe(authorization.document.id);

    const uploaded = await fetch(authorization.upload.url, { method: "PUT", headers: authorization.upload.requiredHeaders, body: pdf });
    expect(uploaded.status).toBe(200);
    const objects = new PrivateObjectStorage(storageConfig);
    const stored = await objects.inspect(new URL(authorization.upload.url).pathname.split("/quarantine/")[1]!);
    expect(stored).toMatchObject({ size: pdf.byteLength, contentType: "application/pdf", serverSideEncryption: "AES256" });
    const complete = await app.inject({ method: "POST", url: `${path}/documents/${authorization.document.id}/complete`, headers: { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf" } });
    expect(complete.statusCode).toBe(202);

    const queue = new EvidenceRepository(pool);
    const logger = { info: vi.fn(), warn: vi.fn() };
    expect(await processNext(queue, objects, logger)).toBe(true);
    expect(await processNext(queue, objects, logger)).toBe(false);
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("fictional invoice integration fixture");

    const context = await app.inject({ method: "GET", url: `${path}/context`, headers: { authorization: sellerAuthorization } });
    expect(context.statusCode).toBe(200);
    expect(context.json()).toMatchObject({ evidence: { status: "ready", files: [{ id: authorization.document.id, status: "ready" }] } });
    expect(JSON.stringify(context.json())).not.toMatch(/objectKey|canonicalHash|commitmentSalt|privateUrl/);
  });

  it("conceals documents from other tenants and rejects idempotency mismatch", async () => {
    const created = await app.inject({ method: "POST", url: sellerInvoices, headers: { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": randomUUID(), "content-type": "application/json" }, payload: { data: { buyerId: sandboxIds.buyerId, invoiceReference: `EVIDENCE-MISMATCH-${randomUUID()}`, issueDate: "2030-01-01", dueDate: "2030-02-01", assetContract: sandboxIds.usdcAssetContract, amountBaseUnits: "10000000000" } } });
    expect(created.statusCode).toBe(201);
    const draftId = created.json().invoice.id as string;
    const path = `${sellerInvoices}/${draftId}/evidence`;
    const idempotencyKey = randomUUID();
    const base = { expectedInvoiceVersion: 1, data: { evidenceVersion: 1, category: "other", displayName: "other.pdf", declaredMimeType: "application/pdf", declaredSizeBytes: pdf.byteLength, sha256Hex: createHash("sha256").update(pdf).digest("hex") } };
    const headers = { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": idempotencyKey, "content-type": "application/json" };
    expect((await app.inject({ method: "POST", url: `${path}/upload-intents`, headers, payload: base })).statusCode).toBe(201);
    const mismatch = await app.inject({ method: "POST", url: `${path}/upload-intents`, headers, payload: { ...base, data: { ...base.data, displayName: "changed.pdf" } } });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().code).toBe("IDEMPOTENCY_KEY_REUSE");
    const crossTenant = await app.inject({ method: "GET", url: `${path}/context`, headers: { authorization: `Bearer sandbox:${sandboxIds.funderUserId}` } });
    expect(crossTenant.statusCode).toBe(404);
  });
});
