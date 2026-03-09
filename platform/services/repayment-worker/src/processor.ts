import type { RepaymentRepository } from "@blockslips/database";
export async function processServicing(
  repository: Pick<RepaymentRepository, "processNext" | "markPastDue">,
  mode: "confirmed" | "unknown" = "confirmed",
) {
  const repayment = await repository.processNext(mode);
  const pastDue = await repository.markPastDue();
  return { repayment, pastDue };
}
