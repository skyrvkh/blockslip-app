import { describe, expect, it } from "vitest";
import { screen } from "./provider.js";

describe("deterministic mock compliance screening", () => {
  it("returns stable fictional results without identity fields", () => {
    const request = {
      subjectId: "10000000-0000-4000-8000-000000000001",
      subjectType: "business" as const,
      checks: ["business", "sanctions", "wallet"],
      scenario: "clear" as const,
      fictional: true as const,
      requestToken: "screening-1",
    };
    expect(screen(request)).toEqual(screen(request));
    expect(screen(request)).toMatchObject({ result: "clear", reasonCodes: ["NO_MATCHES"] });
    expect(JSON.stringify(screen(request))).not.toContain("legalName");
  });
});
