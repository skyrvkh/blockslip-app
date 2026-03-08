import { Writable } from "node:stream";
import { describe, expect, it } from "vitest";
import { createLogger } from "./index.js";

describe("privacy-safe logger", () => {
  it("redacts credentials and personal data", () => {
    let output = "";
    const destination = new Writable({ write(chunk, _encoding, callback) { output += chunk.toString(); callback(); } });
    const logger = createLogger({ service: "test", environment: "test", deliveryProfile: "sandbox_testnet", version: "test" }, { level: "info" }, destination);
    logger.info({ authorization: "Bearer private", email: "person@example.test", amount: "1000 USDC" }, "observed");
    expect(output).not.toContain("Bearer private");
    expect(output).not.toContain("person@example.test");
    expect(output).toContain("[REDACTED]");
    expect(output).toContain("1000 USDC");
  });
});
