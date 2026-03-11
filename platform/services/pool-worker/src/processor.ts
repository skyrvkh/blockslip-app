import type { LiquidityPoolRepository } from "@blockslips/database";

export async function processPoolQueues(repository: Pick<LiquidityPoolRepository, "processWithdrawalQueues">) {
  return repository.processWithdrawalQueues(25, 50);
}
