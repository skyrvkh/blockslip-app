import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const sellerAuthorization = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const sellerPath = `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`;

function command(reference: string): object {
  return { data: { buyerId: sandboxIds.buyerId, invoiceReference: reference, issueDate: "2030-01-01", dueDate: "2030-02-01", assetContract: sandboxIds.usdcAssetContract, amountBaseUnits: "10000000000", purchaseOrderReference: "PO-TEST", description: "Fictional integration invoice" } };
}

describe("authenticated invoice origination", () => {
  let app: NestFastifyApplication;
  let pool: Pool;

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await seedSandbox(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl });
    app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV: "test", STELLAR_NETWORK: "testnet", DATABASE_URL: databaseUrl }));
  });

  afterAll(async () => { await app.close(); await pool.end(); });

  it("resolves the active seller organization and permissions", async () => {
    const response = await app.inject({ method: "GET", url: "/v1/session/context", headers: { authorization: sellerAuthorization, "x-organization-id": sandboxIds.sellerOrganizationId } });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({ selectedOrganization: { id: sandboxIds.sellerOrganizationId }, roles: ["seller_member"], permissions: expect.arrayContaining(["invoice.create"]) });
  });

  it("returns private eligible buyer, asset, and policy context without creating a draft", async () => {
    const before = await pool.query("SELECT count(*)::int AS count FROM invoice.invoices WHERE organization_id=$1", [sandboxIds.sellerOrganizationId]);
    const response = await app.inject({ method: "GET", url: `${sellerPath}/create-context`, headers: { authorization: sellerAuthorization } });
    const after = await pool.query("SELECT count(*)::int AS count FROM invoice.invoices WHERE organization_id=$1", [sandboxIds.sellerOrganizationId]);
    expect(response.statusCode).toBe(200);
    expect(response.headers["cache-control"]).toBe("private, no-store");
    const context = response.json();
    expect(context).toMatchObject({ organization: { eligibility: "eligible" }, buyerOptions: [{ id: sandboxIds.buyerId, enabled: true }], idempotency: { required: true } });
    // Local-chain bootstrap adds fictional BUSDCT alongside the seeded USDC
    // policy. This API contract requires USDC to remain eligible; it does not
    // promise that it is the only enabled asset.
    expect(context.assetOptions).toEqual(expect.arrayContaining([expect.objectContaining({ assetContract: sandboxIds.usdcAssetContract, decimals: 7 })]));
    expect(after.rows[0].count).toBe(before.rows[0].count);
  });

  it("atomically creates, audits, publishes, and replays one draft", async () => {
    const reference = `INV-${randomUUID()}`;
    const idempotencyKey = randomUUID();
    const headers = { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": idempotencyKey, "content-type": "application/json" };
    const first = await app.inject({ method: "POST", url: sellerPath, headers, payload: command(reference) });
    const replay = await app.inject({ method: "POST", url: sellerPath, headers, payload: command(reference) });
    expect(first.statusCode).toBe(201);
    expect(replay.statusCode).toBe(201);
    expect(first.json()).toEqual(replay.json());
    expect(replay.headers["idempotent-replay"]).toBe("true");
    expect(first.headers.location).toContain(first.json().invoice.id);
    const evidence = await pool.query(`SELECT
      (SELECT count(*) FROM invoice.invoices WHERE id=$1) AS invoices,
      (SELECT count(*) FROM platform.audit_events WHERE aggregate_id=$1) AS audits,
      (SELECT count(*) FROM platform.outbox WHERE aggregate_id=$1) AS outbox`, [first.json().invoice.id]);
    expect(evidence.rows[0]).toEqual({ invoices: "1", audits: "1", outbox: "1" });
  });

  it("returns the seller workspace through a stable opaque cursor", async () => {
    const first = await app.inject({ method: "GET", url: `${sellerPath}?pageSize=1`, headers: { authorization: sellerAuthorization } });
    expect(first.statusCode).toBe(200);
    expect(first.headers["cache-control"]).toBe("private, no-store");
    expect(first.json()).toMatchObject({ page: { title: "Invoices" }, summary: { total: expect.any(Number) }, rows: [{ amount: { assetCode: "USDC" }, permittedActions: expect.any(Array) }], pageInfo: { pageSize: 1, hasNextPage: true }, freshness: { source: "transactional" } });
    const firstId = first.json().rows[0].invoiceId;
    const second = await app.inject({ method: "GET", url: `${sellerPath}?pageSize=1&cursor=${encodeURIComponent(first.json().pageInfo.nextCursor)}`, headers: { authorization: sellerAuthorization } });
    expect(second.statusCode).toBe(200);
    expect(second.json().rows[0].invoiceId).not.toBe(firstId);
    const tampered = await app.inject({ method: "GET", url: `${sellerPath}?cursor=not-a-signed-cursor`, headers: { authorization: sellerAuthorization } });
    expect(tampered.statusCode).toBe(400);
  });

  it("rejects idempotency mismatch and normalized duplicate references", async () => {
    const reference = `DUP-${randomUUID()}`;
    const headers = { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": randomUUID(), "content-type": "application/json" };
    expect((await app.inject({ method: "POST", url: sellerPath, headers, payload: command(reference) })).statusCode).toBe(201);
    const mismatch = await app.inject({ method: "POST", url: sellerPath, headers, payload: command(`${reference}-changed`) });
    expect(mismatch.statusCode).toBe(409);
    expect(mismatch.json().code).toBe("IDEMPOTENCY_KEY_REUSE");
    const duplicate = await app.inject({ method: "POST", url: sellerPath, headers: { ...headers, "idempotency-key": randomUUID() }, payload: command(`  ${reference.toLowerCase()}  `) });
    expect(duplicate.statusCode).toBe(409);
    expect(duplicate.json().code).toBe("INVOICE_REFERENCE_CONFLICT");
  });

  it("conceals cross-tenant organization existence and forbids a funder", async () => {
    const crossTenant = await app.inject({ method: "GET", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/invoices/create-context`, headers: { authorization: sellerAuthorization } });
    expect(crossTenant.statusCode).toBe(404);
    const funder = await app.inject({ method: "GET", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/invoices/create-context`, headers: { authorization: `Bearer sandbox:${sandboxIds.funderUserId}` } });
    expect(funder.statusCode).toBe(403);
  });

  it("rejects unknown command fields", async () => {
    const response = await app.inject({ method: "POST", url: sellerPath, headers: { authorization: sellerAuthorization, "x-csrf-token": "sandbox-csrf", "idempotency-key": randomUUID(), "content-type": "application/json" }, payload: { ...command("UNKNOWN"), unexpected: true } });
    expect(response.statusCode).toBe(400);
  });
});
