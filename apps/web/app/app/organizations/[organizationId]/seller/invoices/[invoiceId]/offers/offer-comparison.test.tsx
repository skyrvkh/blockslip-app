import { fireEvent, render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it, vi } from "vitest";
import type { SellerOffersContext } from "@/lib/types";
import { OfferComparison } from "./offer-comparison";
vi.mock("@/components/chain-wallet-action",()=>({ChainWalletAction:({title}:{title:string})=><p>{title}</p>}));

const context: SellerOffersContext = {
  profile: "sandbox_testnet",
  invoice: {
    id: "50000000-0000-4000-8000-000000000001",
    reference: "INV-1000",
    state: "offer_made",
    version: 6,
    amountBaseUnits: "10000000000",
    assetCode: "USDC",
    assetDecimals: 7,
    executionMode: "deterministic_legacy",
  },
  offers: [
    {
      id: "90000000-0000-4000-8000-000000000001",
      funderOrganizationId: "10000000-0000-4000-8000-000000000002",
      funderDisplayLabel: "Northstar Liquidity (Fictional)",
      state: "active",
      version: 1,
      advanceAmount: "8000000000",
      funderRepaymentAmount: "9000000000",
      platformFeeAmount: "200000000",
      sellerResidualAmount: "800000000",
      expiresAt: "2030-01-03T00:00:00.000Z",
      createdAt: "2030-01-01T00:00:00.000Z",
      termsCommitment: "a".repeat(64),
    },
  ],
  disclosure: {
    version: "sandbox-financing-disclosure-v1",
    text: "This fictional Testnet offer creates no real claim.",
    commitment: "b".repeat(64),
  },
  permittedActions: { accept: { enabled: true } },
};

describe("offer comparison", () => {
  it("renders the full waterfall and gated decision accessibly", async () => {
    const { container, getByRole, getByText } = render(
      <OfferComparison
        organizationId="10000000-0000-4000-8000-000000000001"
        context={context}
      />,
    );
    expect(getByText("800.0000000 USDC")).toBeVisible();
    expect(getByText("900.0000000 USDC")).toBeVisible();
    expect(getByText("20.0000000 USDC")).toBeVisible();
    expect(getByText("80.0000000 USDC")).toBeVisible();
    expect(
      getByRole("button", { name: "Accept selected offer" }),
    ).toBeDisabled();
    expect((await axe.run(container)).violations).toEqual([]);
  });
  it("uses wallet acceptance for a Soroban invoice", () => {
    const soroban = { ...context, invoice: { ...context.invoice, executionMode: "soroban" as const } };
    const { getByText, getByRole, queryByRole } = render(<OfferComparison organizationId="10000000-0000-4000-8000-000000000001" context={soroban} />);
    fireEvent.click(getByRole("radio", { name: "Select offer" }));
    expect(getByText("Accept with your wallet")).toBeInTheDocument();
    expect(queryByRole("button", { name: "Accept selected offer" })).toBeNull();
  });
});
