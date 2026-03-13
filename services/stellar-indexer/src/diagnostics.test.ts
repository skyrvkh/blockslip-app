import { describe, expect, it } from "vitest";
import { indexerErrorCode } from "./diagnostics.js";

describe("indexer diagnostics",()=>{
  it("classifies dependency outages without retaining connection details",()=>expect(indexerErrorCode(new Error("connect ECONNREFUSED 127.0.0.1:55432"))).toBe("DEPENDENCY_UNAVAILABLE"));
  it("classifies unsupported event schemas",()=>expect(indexerErrorCode(new Error("Unsupported contract event schema: future_event"))).toBe("EVENT_SCHEMA_UNSUPPORTED"));
});
