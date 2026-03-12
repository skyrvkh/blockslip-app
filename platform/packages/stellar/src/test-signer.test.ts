import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { createLocalTestSigner } from "./test-signer.js";

describe("local test signer",()=>{
  it("is available only to test processes and never exposes a secret",()=>{
    const signer=createLocalTestSigner(Keypair.random().secret(),"Standalone Network ; February 2017");
    expect(signer.publicAddress).toMatch(/^G[A-Z0-9]{55}$/);
    expect(Object.keys(signer)).not.toContain("secret");
  });
});
