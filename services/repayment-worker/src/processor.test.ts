import { describe, expect, it, vi } from "vitest";
import { processServicing } from "./processor.js";
describe("repayment servicing processor", () => {
  it("reconciles a repayment and evaluates due invoices", async () => {
    const repository = {
      processNext: vi
        .fn()
        .mockResolvedValue({ processed: true, state: "reconciled" }),
      markPastDue: vi.fn().mockResolvedValue({ transitioned: 1 }),
    };
    await expect(processServicing(repository as never)).resolves.toEqual({
      repayment: { processed: true, state: "reconciled" },
      pastDue: { transitioned: 1 },
    });
    expect(repository.processNext).toHaveBeenCalledWith("confirmed");
  });
  it("preserves unknown outcomes", async () => {
    const repository = {
      processNext: vi
        .fn()
        .mockResolvedValue({ processed: true, state: "outcome_unknown" }),
      markPastDue: vi.fn().mockResolvedValue({ transitioned: 0 }),
    };
    await expect(
      processServicing(repository as never, "unknown"),
    ).resolves.toMatchObject({ repayment: { state: "outcome_unknown" } });
  });
});
