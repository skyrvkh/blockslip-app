import { describe, expect, it, vi } from "vitest";
import { processFunding } from "./processor.js";
describe("funding processor", () => {
  it("requests a confirmed outcome by default", async () => {
    const repository = {
      processNext: vi.fn().mockResolvedValue({
        processed: true,
        intentId: "intent",
        state: "reconciled",
      }),
    };
    await expect(processFunding(repository as never)).resolves.toMatchObject({
      state: "reconciled",
    });
    expect(repository.processNext).toHaveBeenCalledWith("confirmed");
  });
  it("preserves an unknown outcome for recovery", async () => {
    const repository = {
      processNext: vi
        .fn()
        .mockResolvedValue({ processed: true, state: "outcome_unknown" }),
    };
    await expect(
      processFunding(repository as never, "unknown"),
    ).resolves.toMatchObject({ state: "outcome_unknown" });
  });
});
