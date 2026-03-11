import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger, runtimeTelemetry, startTelemetry } from "./index.js";

describe("privacy-safe logger", () => {
  it("redacts credentials and personal data", () => {
    let output = "";
    const destination = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
    const logger = createLogger({ service: "test", environment: "test", deliveryProfile: "sandbox_testnet", version: "test" }, { level: "info" }, destination);
    logger.info({ authorization: "Bearer private", email: "person@example.test", signedXdr: "secret-envelope", unsignedXdr: "prepared-envelope", amount: "1000 USDC" }, "observed");
    expect(output).not.toContain("Bearer private");
    expect(output).not.toContain("person@example.test");
    expect(output).not.toContain("secret-envelope");
    expect(output).not.toContain("prepared-envelope");
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("1000 USDC");
  });
  it("keeps telemetry a safe no-op when no collector is configured", async () => {
    const previous=process.env.OTEL_EXPORTER_OTLP_ENDPOINT;delete process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
    const handle=startTelemetry({service:"test",environment:"test",deliveryProfile:"sandbox_testnet",version:"test"});
    expect(handle.enabled).toBe(false);
    const operation=runtimeTelemetry("test").start("unit.operation");operation.end("success");operation.end("failed");
    await handle.shutdown();if(previous)process.env.OTEL_EXPORTER_OTLP_ENDPOINT=previous;
  });
});
