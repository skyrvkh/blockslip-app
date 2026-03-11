import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const complianceAuth = `Bearer sandbox:${sandboxIds.complianceUserId}`;

describe("fictional compliance operations", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let provider: Server;

  beforeAll(async () => {
    await migrateDatabase(databaseUrl);
    await seedSandbox(databaseUrl);
    provider = createServer(async (request, response) => {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as { scenario: string; requestToken: string };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify({
        provider: "deterministic_mock",
        providerRequestId: createHash("sha256").update(body.requestToken).digest("hex"),
        result: body.scenario,
        reasonCodes: body.scenario === "clear" ? ["NO_MATCHES"] : ["MANUAL_REVIEW_SCENARIO"],
        policyVersion: "sandbox-screening-v1",
      }));
    });
    await new Promise<void>((resolve) => provider.listen(0, "127.0.0.1", resolve));
    const address = provider.address();
    if (!address || typeof address === "string") throw new Error("PROVIDER_ADDRESS_INVALID");
    pool = new Pool({ connectionString: databaseUrl });
    app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV: "test", DATABASE_URL: databaseUrl, COMPLIANCE_PROVIDER_URL: `http://127.0.0.1:${address.port}` }));
  });

  afterAll(async () => {
    await app.close();
    await pool.end();
    await new Promise<void>((resolve, reject) => provider.close((error) => error ? reject(error) : resolve()));
  });

  it("screens a counterparty, opens one case, resolves it, and preserves tenant concealment", async () => {
    const base = `/v1/organizations/${sandboxIds.complianceOrganizationId}/compliance`;
    const workspace = await app.inject({ method: "GET", url: `${base}/counterparties`, headers: { authorization: complianceAuth } });
    expect(workspace.statusCode, workspace.body).toBe(200);
    expect(workspace.json()).toMatchObject({ profile: "sandbox_testnet", summary: { counterparties: 5 } });
    expect(workspace.json().items).toEqual(expect.arrayContaining([expect.objectContaining({ organizationId: sandboxIds.buyerOrganizationId })]));
    const hidden = await app.inject({ method: "GET", url: `${base}/counterparties`, headers: { authorization: `Bearer sandbox:${sandboxIds.sellerUserId}` } });
    expect(hidden.statusCode).toBe(404);

    const detailUrl = `${base}/counterparties/${sandboxIds.buyerOrganizationId}`;
    const before = await app.inject({ method: "GET", url: detailUrl, headers: { authorization: complianceAuth } });
    expect(before.statusCode).toBe(200);
    expect(before.json()).toMatchObject({ beneficialOwnership: { identityDataStored: false }, disclosure: expect.stringContaining("Fictional") });

    const key = randomUUID();
    const command = { expectedProfileVersion: before.json().counterparty.version, scenario: "review", fictional: true };
    const headers = commandHeaders(key);
    const screened = await app.inject({ method: "POST", url: `${detailUrl}/screenings`, headers, payload: command });
    const replay = await app.inject({ method: "POST", url: `${detailUrl}/screenings`, headers, payload: command });
    expect(screened.statusCode, screened.body).toBe(201);
    expect(replay.headers["idempotency-replayed"]).toBe("true");
    expect(replay.json()).toEqual(screened.json());
    expect(screened.json()).toMatchObject({ profile: { state: "needs_information" }, screening: { result: "review" }, complianceCase: { state: "open", version: 1 } });
    const caseId = screened.json().complianceCase.id as string;

    const decided = await app.inject({
      method: "POST",
      url: `${base}/cases/${caseId}/decisions`,
      headers: commandHeaders(randomUUID()),
      payload: { expectedVersion: 1, outcome: "false_positive", rationale: "Deterministic sandbox fixture confirmed as a fictional false positive.", fictional: true },
    });
    expect(decided.statusCode, decided.body).toBe(201);
    expect(decided.json()).toMatchObject({ profile: { state: "approved" }, complianceCase: { state: "resolved", version: 2 } });

    const after = await app.inject({ method: "GET", url: detailUrl, headers: { authorization: complianceAuth } });
    const afterDetail = after.json();
    expect(afterDetail).toMatchObject({ counterparty: { state: "approved", riskTier: "medium" } });
    expect(afterDetail.cases[0]).toMatchObject({ id: caseId, state: "resolved", outcome: "false_positive" });
    expect(afterDetail.screenings[0]).toMatchObject({ result: "review", reasonCodes: ["MANUAL_REVIEW_SCENARIO"] });
    const evidence = await pool.query("SELECT (SELECT count(*)::int FROM platform.audit_events WHERE aggregate_id=$1) audits,(SELECT count(*)::int FROM platform.outbox WHERE aggregate_id=$1) outbox", [caseId]);
    expect(evidence.rows[0]).toEqual({ audits: 1, outbox: 1 });
  });
});

function commandHeaders(key: string) {
  return { authorization: complianceAuth, "content-type": "application/json", "x-csrf-token": "sandbox-csrf", "idempotency-key": key };
}
