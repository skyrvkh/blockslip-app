import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const auth = (userId: string) => `Bearer sandbox:${userId}`;
const headers = (userId: string, key = randomUUID()) => ({ authorization: auth(userId), "content-type": "application/json", "x-csrf-token": "sandbox-csrf", "idempotency-key": key });

describe("sandbox liquidity-pool API", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  beforeAll(async () => {
    await migrateDatabase(databaseUrl); pool = new Pool({ connectionString: databaseUrl });
    await pool.query("TRUNCATE liquidity.pool_statements,liquidity.participation_transfers,liquidity.pool_losses,liquidity.pool_valuations,liquidity.withdrawal_requests,liquidity.pool_repayments,liquidity.participations,liquidity.pool_allocations,liquidity.pool_deposits,liquidity.pool_holdings,liquidity.funding_pools CASCADE");
    await seedSandbox(databaseUrl); app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV: "test", DATABASE_URL: databaseUrl }));
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("mints exact shares for two qualified fictional funders and queues a withdrawal", async () => {
    const firstUrl = `/v1/organizations/${sandboxIds.funderOrganizationId}/pools/${sandboxIds.sandboxPoolId}/deposits`;
    const firstKey = randomUUID();
    const first = await app.inject({ method: "POST", url: firstUrl, headers: headers(sandboxIds.funderUserId, firstKey), payload: { amount: "1000000000" } });
    const replay = await app.inject({ method: "POST", url: firstUrl, headers: headers(sandboxIds.funderUserId, firstKey), payload: { amount: "1000000000" } });
    expect(first.statusCode, first.body).toBe(201); expect(replay.headers["idempotency-replayed"]).toBe("true");
    const second = await app.inject({ method: "POST", url: `/v1/organizations/${sandboxIds.communityFunderOrganizationId}/pools/${sandboxIds.sandboxPoolId}/deposits`, headers: headers(sandboxIds.communityFunderUserId), payload: { amount: "500000000" } });
    expect(second.statusCode, second.body).toBe(201);

    const workspace = await app.inject({ method: "GET", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/pools`, headers: { authorization: auth(sandboxIds.funderUserId) } });
    expect(workspace.statusCode, workspace.body).toBe(200);
    expect(workspace.json()).toMatchObject({ profile: "sandbox_testnet", items: [expect.objectContaining({ id: sandboxIds.sandboxPoolId, state: "active", balances: expect.objectContaining({ cash: "1500000000", totalShares: "1500000000" }), holding: expect.objectContaining({ settledShares: "1000000000" }) })] });

    const withdrawal = await app.inject({ method: "POST", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/pools/${sandboxIds.sandboxPoolId}/withdrawals`, headers: headers(sandboxIds.funderUserId), payload: { shares: "100000000" } });
    expect(withdrawal.statusCode, withdrawal.body).toBe(202); expect(withdrawal.json().resource.state).toBe("queued");
  });

  it("validates commands, conceals tenants, and enforces optimistic pool state", async () => {
    const invalid = await app.inject({ method: "POST", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/pools/${sandboxIds.sandboxPoolId}/deposits`, headers: headers(sandboxIds.funderUserId), payload: { amount: "1.5" } });
    expect(invalid.statusCode).toBe(400);
    const hidden = await app.inject({ method: "GET", url: `/v1/organizations/${sandboxIds.funderOrganizationId}/pools`, headers: { authorization: auth(sandboxIds.communityFunderUserId) } });
    expect(hidden.statusCode).toBe(404);

    const opsBase = `/v1/organizations/${sandboxIds.operationsOrganizationId}/pools`;
    const current = await app.inject({ method: "GET", url: opsBase, headers: { authorization: auth(sandboxIds.operationsUserId) } });
    const version = current.json().items[0].version as number;
    const suspended = await app.inject({ method: "POST", url: `${opsBase}/${sandboxIds.sandboxPoolId}/state`, headers: headers(sandboxIds.operationsUserId), payload: { expectedVersion: version, state: "suspended" } });
    expect(suspended.statusCode, suspended.body).toBe(201);
    const stale = await app.inject({ method: "POST", url: `${opsBase}/${sandboxIds.sandboxPoolId}/state`, headers: headers(sandboxIds.operationsUserId), payload: { expectedVersion: version, state: "active" } });
    expect(stale.statusCode).toBe(409); expect(stale.json()).toMatchObject({ code: "VERSION_CONFLICT" });
    const resumed = await app.inject({ method: "POST", url: `${opsBase}/${sandboxIds.sandboxPoolId}/state`, headers: headers(sandboxIds.operationsUserId), payload: { expectedVersion: version + 1, state: "active" } });
    expect(resumed.statusCode, resumed.body).toBe(201);
  });
});
