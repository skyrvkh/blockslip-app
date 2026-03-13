import { createHash } from "node:crypto";

export type ScreeningScenario = "clear" | "review" | "potential_match";
export type ScreeningRequest = Readonly<{
  subjectId: string;
  subjectType: "business";
  checks: string[];
  scenario: ScreeningScenario;
  fictional: true;
  requestToken: string;
}>;

export function screen(input: ScreeningRequest) {
  if (!input.fictional || input.subjectType !== "business") throw new Error("SANDBOX_ONLY");
  if (!/^[0-9a-f-]{36}$/.test(input.subjectId) || !input.checks.length || !input.requestToken)
    throw new Error("REQUEST_INVALID");
  const providerRequestId = createHash("sha256")
    .update("blockslips:mock-compliance:v1")
    .update(input.requestToken)
    .update(input.subjectId)
    .digest("hex");
  const reasons: Record<ScreeningScenario, string[]> = {
    clear: ["NO_MATCHES"],
    review: ["MANUAL_REVIEW_SCENARIO"],
    potential_match: ["FICTIONAL_POTENTIAL_MATCH"],
  };
  return {
    provider: "deterministic_mock" as const,
    providerRequestId,
    result: input.scenario,
    reasonCodes: reasons[input.scenario],
    policyVersion: "sandbox-screening-v1",
  };
}
