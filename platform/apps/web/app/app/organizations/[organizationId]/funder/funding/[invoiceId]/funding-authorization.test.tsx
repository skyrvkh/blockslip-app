import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { FundingContext } from "@/lib/types";
import { FundingAuthorization } from "./funding-authorization";
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/chain-wallet-action", () => ({ ChainWalletAction: () => null }));
const context: FundingContext = {
  profile: "sandbox_testnet",
  adapter: "deterministic_sandbox_ledger",
  invoice: {
    id: "invoice",
    reference: "INV-1000",
    state: "offer_accepted",
    version: 6,
    sellerDisplayLabel: "Harborlight",
    amountBaseUnits: "10000000000",
    assetCode: "USDC",
    assetDecimals: 7,
    executionMode: "deterministic_legacy",
  },
  offer: {
    id: "offer",
    version: 2,
    advanceAmount: "8000000000",
    funderRepaymentAmount: "9000000000",
    platformFeeAmount: "200000000",
    sellerResidualAmount: "800000000",
    expiresAt: "2030-01-02T00:00:00Z",
  },
  readiness: {
    state: "ready",
    observedAt: new Date().toISOString(),
    checks: [],
    funderAddress: "GBBBBB",
    sellerAddress: "GAAAAA",
  },
  contract: { wasmHash: "f".repeat(64), atomicFunction: "fund_and_advance" },
  intent: null,
  disclosure: {
    version: "sandbox-funding-disclosure-v1",
    text: "No real value.",
  },
};
describe("funding authorization", () => {
  it("gates preparation behind the sandbox disclosure without accessibility violations", async () => {
    const { container, getByRole } = render(
      <FundingAuthorization organizationId="funder" context={context} />,
    );
    expect(getByRole("button", { name: "Prepare transaction" })).toBeDisabled();
    expect((await axe.run(container)).violations).toEqual([]);
  });
  it("removes the deterministic adapter for a Soroban invoice", () => {
    const soroban = { ...context, invoice: { ...context.invoice, executionMode: "soroban" as const } };
    const { getByText, queryByRole } = render(<FundingAuthorization organizationId="funder" context={soroban} />);
    expect(getByText(/real Soroban lifecycle step/i)).toBeInTheDocument();
    expect(queryByRole("button", { name: "Prepare transaction" })).toBeNull();
  });
});
