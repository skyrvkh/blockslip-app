import { describe, expect, it } from "vitest";
import { loadRuntimeConfig } from "./runtime-config.js";

describe("runtime configuration", () => {
  it("defaults to the local sandbox profile", () => {
    expect(loadRuntimeConfig({ NODE_ENV: "test" })).toMatchObject({ deliveryProfile: "sandbox_testnet", network: "local", port: 4000, stellar:{rpcUrl:"http://127.0.0.1:8000/rpc",networkPassphrase:"Standalone Network ; February 2017"} });
  });

  it("fails closed when production mainnet is requested", () => {
    expect(() => loadRuntimeConfig({ DELIVERY_PROFILE: "production_mainnet" })).toThrowError(/disabled/);
  });
});
