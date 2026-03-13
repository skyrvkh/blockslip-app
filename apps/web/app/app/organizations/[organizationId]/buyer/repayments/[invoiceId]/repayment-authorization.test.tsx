import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { RepaymentContext } from "@/lib/types";
import { RepaymentAuthorization } from "./repayment-authorization";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
vi.mock("@/components/chain-wallet-action", () => ({ ChainWalletAction: () => null }));

const context: RepaymentContext = {
  profile: "sandbox_testnet",
  adapter: "deterministic_sandbox_ledger",
  invoice: {
    id: "invoice",
    reference: "INV-1000",
    state: "advanced",
    version: 7,
    sellerDisplayLabel: "Harborlight Studio (Fictional)",
    amountBaseUnits: "10000000000",
    assetCode: "USDC",
    assetContract: "CAAAAA",
    assetDecimals: 7,
    dueAt: "2030-02-01T00:00:00Z",
    executionMode: "deterministic_legacy",
  },
  offer: {
    id: "offer",
    funderOrganizationId: "funder",
    funderDisplayLabel: "Northstar Capital (Fictional)",
    advancePrincipal: "8000000000",
    funderRepayment: "9000000000",
    platformFee: "200000000",
    expectedSellerResidual: "800000000",
  },
  instruction: {
    id: "instruction",
    state: "issued",
    version: 1,
    network: "testnet",
    destinationContractAddress: "CINVOICE",
    paymentReference: "BS-INVOICE",
    expiresAt: "2030-05-01T00:00:00Z",
    payerAddress: "GCCCCC",
  },
  totals: {
    version: 1,
    totalRepaid: "0",
    outstanding: "10000000000",
    principalPaid: "0",
    financingChargePaid: "0",
    platformFeePaid: "0",
    sellerResidualPaid: "0",
  },
  repayments: [],
  disclosure: { version: "sandbox-repayment-disclosure-v1", text: "No real value." },
};

describe("repayment authorization", () => {
  it("shows the exact canonical waterfall and gates preparation without accessibility violations", async () => {
    const { container, getByRole, getByText } = render(
      <RepaymentAuthorization organizationId="buyer" context={context} />,
    );
    expect(getByRole("button", { name: "Prepare repayment" })).toBeDisabled();
    expect(getByText("800.0000000 USDC")).toBeInTheDocument();
    expect(getByText("100.0000000 USDC")).toBeInTheDocument();
    expect(getByText("20.0000000 USDC")).toBeInTheDocument();
    expect(getByText("80.0000000 USDC")).toBeInTheDocument();
    expect((await axe.run(container)).violations).toEqual([]);
  });
  it("removes the deterministic adapter for a Soroban invoice", () => {
    const soroban = { ...context, invoice: { ...context.invoice, executionMode: "soroban" as const } };
    const { getByText, queryByRole } = render(<RepaymentAuthorization organizationId="buyer" context={soroban} />);
    expect(getByText(/repayment is allocated by the invoice contract/i)).toBeInTheDocument();
    expect(queryByRole("button", { name: "Prepare repayment" })).toBeNull();
  });
});
