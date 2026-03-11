import { describe, expect, it, vi } from "vitest";
import { processPoolQueues } from "./processor.js";

describe("pool queue processor", () => {
  it("processes bounded FIFO withdrawal batches", async () => {
    const repository = { processWithdrawalQueues: vi.fn().mockResolvedValue({ pools: 2, examined: 4, filled: 3, partial: 1 }) };
    await expect(processPoolQueues(repository as never)).resolves.toEqual({ pools: 2, examined: 4, filled: 3, partial: 1 });
    expect(repository.processWithdrawalQueues).toHaveBeenCalledWith(25, 50);
  });
});
