import { describe, expect, it } from "vitest";
import { expectedEventFor, normalizeEventName, safeJson } from "./processor.js";

describe("stellar indexer event safety",()=>{
  it("normalizes stable event identifiers without accepting a different schema",()=>expect(normalizeEventName("Advance_ReleasedV1")).toBe("advancereleasedv1"));
  it("converts bigint event payload fields to lossless strings",()=>expect(safeJson({amount:1_000_000_000n,nested:[2n]})).toEqual({amount:"1000000000",nested:["2"]}));
  it("requires the factory deployment event before projecting invoice creation",()=>expect(expectedEventFor("create_and_submit")).toBe("invoicedeployedv1"));
  it("maps each post-deployment action to its canonical proof event",()=>expect({verify:expectedEventFor("verify"),offer:expectedEventFor("make_offer"),advance:expectedEventFor("fund_and_advance"),repayment:expectedEventFor("repay")}).toEqual({verify:"statechangedv1",offer:"offermadev1",advance:"advancereleasedv1",repayment:"repaymentallocatedv1"}));
});
