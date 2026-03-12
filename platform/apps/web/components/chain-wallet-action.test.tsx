import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ChainWalletAction } from "./chain-wallet-action";

vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(() => vi.unstubAllGlobals());

describe("chain wallet action", () => {
  it("shows readiness checks and never enables a blocked transaction", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok:true, json:async()=>({state:"blocked",network:"local",networkPassphrase:"Standalone Network ; February 2017",walletAddress:null,checks:[{code:"wallet_binding",status:"block",label:"No active wallet is bound for this network."}]}) }));
    render(<ChainWalletAction organizationId="seller" action="create_and_submit" invoiceId="invoice" expectedInvoiceVersion={1} title="Submit with your wallet" />);
    await waitFor(() => expect(screen.getByText("No active wallet is bound for this network.")).toBeInTheDocument());
    expect(screen.getByRole("button", { name:"Prepare wallet transaction" })).toBeDisabled();
  });
});
