import { describe, expect, it } from "vitest";
import { normalizeEventName, safeJson } from "./processor.js";

describe("stellar indexer event safety",()=>{
  it("normalizes stable event identifiers without accepting a different schema",()=>expect(normalizeEventName("Advance_ReleasedV1")).toBe("advancereleasedv1"));
  it("converts bigint event payload fields to lossless strings",()=>expect(safeJson({amount:1_000_000_000n,nested:[2n]})).toEqual({amount:"1000000000",nested:["2"]}));
});
