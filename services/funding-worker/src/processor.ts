import type { FundingRepository } from "@blockslips/database";

export function processFunding(
  repository: Pick<FundingRepository, "processNext">,
  mode: "confirmed" | "unknown" = "confirmed",
) {
  return repository.processNext(mode);
}
