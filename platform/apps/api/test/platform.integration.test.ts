import "reflect-metadata";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

describe("Blockslips API foundation", () => {
  let app: NestFastifyApplication;

  beforeAll(async () => {
    app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV: "test", STELLAR_NETWORK: "testnet" }));
  });

  afterAll(async () => {
    await app.close();
  });

  it("reports liveness with a correlation ID", async () => {
    const response = await app.inject({ method: "GET", url: "/health/live", headers: { "x-correlation-id": "test-correlation-001" } });
    expect(response.statusCode).toBe(200);
    expect(response.headers["x-correlation-id"]).toBe("test-correlation-001");
    expect(response.json()).toEqual({ status: "up", service: "blockslips-api", version: "0.1.0" });
  });

  it("exposes only the gated sandbox context and canonical economics", async () => {
    const response = await app.inject({ method: "GET", url: "/api/v1/platform/context" });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      product: { id: "blockslips", name: "Blockslips" },
      delivery: { profile: "sandbox_testnet", network: "testnet", productionMainnetEnabled: false },
      canonicalDemo: {
        invoiceAmount: "10000000000",
        advanceAmount: "8000000000",
        funderRepaymentAmount: "9000000000",
        platformFeeAmount: "200000000",
        sellerResidualAmount: "800000000",
      },
    });
  });
});
