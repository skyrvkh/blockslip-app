import { render } from "@testing-library/react";
import axe from "axe-core";
import { describe, expect, it } from "vitest";
import type { OpportunityContext } from "@/lib/types";
import { OfferForm } from "./offer-form";

const context: OpportunityContext = {
  profile: "sandbox_testnet",
  opportunity: {
    invoiceId: "50000000-0000-4000-8000-000000000001",
    sellerDisplayLabel: "Harborlight Studio (Fictional)",
    invoiceReference: "INV-1000",
    invoiceVersion: 5,
    buyerDisplayLabel: "Aurora Retail (Fictional)",
    amount: {
      baseUnits: "10000000000",
      decimals: 7,
      display: "1000.0000000",
      assetCode: "USDC",
      assetContract: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
    },
    dueDate: "2030-02-01",
    executionMode: "deterministic_legacy",
    tenorDays: 31,
    route: "/opportunity",
  },
  mandate: {
    maximumSingleAdvance: "100000000000",
    maximumTotalExposure: "500000000000",
    reservedExposure: "0",
    availableExposure: "500000000000",
    maximumTenorDays: 90,
  },
  disclosure: {
    version: "sandbox-financing-disclosure-v1",
    text: "This fictional Testnet offer creates no real claim.",
    commitment: "a".repeat(64),
  },
  permittedActions: { makeOffer: { enabled: true } },
};

describe("offer form", () => {
  it("renders exact canonical terms without accessibility violations", async () => {
    const { container, getByLabelText, getByRole, getByText } = render(
      <OfferForm
        organizationId="10000000-0000-4000-8000-000000000002"
        context={context}
      />,
    );
    expect(getByLabelText("Advance amount")).toHaveValue("8000000000");
    expect(getByLabelText("Funder repayment")).toHaveValue("9000000000");
    expect(getByLabelText("Platform fee")).toHaveValue("200000000");
    expect(getByText("80.0000000 USDC")).toBeVisible();
    expect(
      getByRole("button", { name: "Create financing offer" }),
    ).toBeDisabled();
    expect((await axe.run(container)).violations).toEqual([]);
  });
});
