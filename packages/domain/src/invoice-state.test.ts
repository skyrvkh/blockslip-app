import { describe, expect, it } from "vitest";
import { assertInvoiceTransition, canTransitionInvoice } from "./index.js";

describe("invoice state machine", () => {
  it("allows the canonical lifecycle", () => {
    const path = ["draft", "ready_to_submit", "submitted", "verified", "offer_made", "offer_accepted", "funded", "advanced", "repaid", "settled"] as const;
    for (let index = 0; index < path.length - 1; index += 1) {
      expect(canTransitionInvoice(path[index]!, path[index + 1]!)).toBe(true);
    }
  });

  it("rejects settling before repayment", () => {
    expect(() => assertInvoiceTransition("advanced", "settled")).toThrowError(/cannot transition/);
  });
});
