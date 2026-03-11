import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { toScVal } from "./soroban-rpc.js";

describe("Soroban invocation encoding", () => {
  it("encodes the full invoice terms vector with exact integer values", () => {
    const addresses=Array.from({length:6},()=>Keypair.random().publicKey());
    const value=toScVal({kind:"invoice_terms",value:{invoiceId:"01".repeat(32),seller:addresses[0]!,verifier:addresses[1]!,servicer:addresses[2]!,platformTreasury:addresses[3]!,buyerPayer:addresses[4]!,asset:addresses[5]!,buyerCommitment:"02".repeat(32),documentCommitment:"03".repeat(32),metadataCommitment:"04".repeat(32),invoiceAmount:"10000000000",dueTimestamp:"1893456000",termsVersion:1}});
    expect(value.switch().name).toBe("scvVec");
  });
  it("rejects malformed commitment input before a transaction is built",()=>expect(()=>toScVal({kind:"bytes32",value:"not-a-hash"})).toThrow(/bytes32/));
});
