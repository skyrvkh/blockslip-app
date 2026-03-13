import { Keypair } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { toScVal } from "./soroban-rpc.js";

describe("Soroban invocation encoding", () => {
  it("encodes the full invoice terms as the Rust contracttype map", () => {
    const addresses=Array.from({length:6},()=>Keypair.random().publicKey());
    const value=toScVal({kind:"invoice_terms",value:{invoiceId:"01".repeat(32),seller:addresses[0]!,verifier:addresses[1]!,servicer:addresses[2]!,platformTreasury:addresses[3]!,buyerPayer:addresses[4]!,asset:addresses[5]!,buyerCommitment:"02".repeat(32),documentCommitment:"03".repeat(32),metadataCommitment:"04".repeat(32),invoiceAmount:"10000000000",dueTimestamp:"1893456000",termsVersion:1}});
    expect(value.switch().name).toBe("scvMap");
    expect(value.map().map((entry)=>entry.key().sym().toString())).toEqual(["asset","buyer_commitment","buyer_payer","document_commitment","due_timestamp","invoice_amount","invoice_id","metadata_commitment","platform_treasury","seller","servicer","terms_version","verifier"]);
  });
  it("encodes offer terms with the Rust field names rather than a positional vector",()=>{
    const funder=Keypair.random().publicKey();
    const value=toScVal({kind:"offer_terms",value:{funder,advancePrincipal:"8000000000",financingCharge:"1000000000",platformFee:"200000000",expiresAt:"1893456000",legalTermsCommitment:"05".repeat(32)}});
    expect(value.switch().name).toBe("scvMap");
    expect(value.map().map((entry)=>entry.key().sym().toString())).toEqual(["advance_principal","expires_at","financing_charge","funder","legal_terms_commitment","platform_fee"]);
  });
  it("rejects malformed commitment input before a transaction is built",()=>expect(()=>toScVal({kind:"bytes32",value:"not-a-hash"})).toThrow(/bytes32/));
});
