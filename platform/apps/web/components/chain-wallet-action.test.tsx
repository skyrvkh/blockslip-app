import { fireEvent, render, screen, waitFor } from "@testing-library/react";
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
  it("binds the immutable commitment into the exact transaction intent", async () => {
    const fetch=vi.fn()
      .mockResolvedValueOnce({ok:true,json:async()=>({state:"ready",network:"local",networkPassphrase:"Standalone Network ; February 2017",walletAddress:"GSELLER",checks:[{code:"wallet_binding",status:"pass",label:"Wallet binding is active"}]})})
      .mockResolvedValueOnce({ok:true,json:async()=>({intent:{id:"intent",state:"prepared",contractAddress:"CFACTORY",unsignedXdr:"AAAA",transactionHash:null,expiresAt:"2030-01-01T00:00:00.000Z",updatedAt:"2030-01-01T00:00:00.000Z"}})});
    vi.stubGlobal("fetch",fetch);
    render(<ChainWalletAction organizationId="seller" action="create_and_submit" invoiceId="invoice" expectedInvoiceVersion={1} commitment={"a".repeat(64)} title="Submit with your wallet" />);
    await waitFor(()=>expect(screen.getByRole("button",{name:"Prepare wallet transaction"})).toBeEnabled());
    fireEvent.click(screen.getByRole("button",{name:"Prepare wallet transaction"}));
    await waitFor(()=>expect(fetch).toHaveBeenCalledTimes(2));
    const [,request]=fetch.mock.calls[1]!;
    expect(JSON.parse(request.body)).toMatchObject({action:"create_and_submit",invoiceId:"invoice",expectedInvoiceVersion:1,commitment:"a".repeat(64)});
  });
});
