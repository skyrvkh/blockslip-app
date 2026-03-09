import { Inject, Injectable, ServiceUnavailableException } from "@nestjs/common";
import type { ScreeningProviderResult } from "@blockslips/database";
import type { RuntimeConfig } from "./runtime-config.js";

@Injectable()
export class ComplianceProvider {
  public constructor(@Inject("RuntimeConfig") private readonly config: RuntimeConfig) {}

  public async screen(input: {
    subjectOrganizationId: string;
    scenario: "clear" | "review" | "potential_match";
    requestToken: string;
  }): Promise<ScreeningProviderResult> {
    try {
      const response = await fetch(`${this.config.complianceProviderUrl}/v1/screenings`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-correlation-id": input.requestToken },
        body: JSON.stringify({
          subjectId: input.subjectOrganizationId,
          subjectType: "business",
          checks: ["business", "sanctions", "wallet"],
          scenario: input.scenario,
          fictional: true,
          requestToken: input.requestToken,
        }),
        signal: AbortSignal.timeout(3_000),
      });
      if (!response.ok) throw new Error("PROVIDER_REJECTED");
      const result = (await response.json()) as ScreeningProviderResult;
      if (result.provider !== "deterministic_mock" || result.result !== input.scenario)
        throw new Error("PROVIDER_RESPONSE_INVALID");
      return result;
    } catch {
      throw new ServiceUnavailableException({ code: "COMPLIANCE_PROVIDER_UNAVAILABLE" });
    }
  }
}
