/** Browser wallets must sign the exact XDR prepared by the API. */
export type BrowserWallet = Readonly<{
  getAddress(): Promise<string>;
  signTransaction(input: { xdr: string; networkPassphrase: string }): Promise<{ signedXdr: string }>;
}>;

declare global {
  interface Window {
    freighterApi?: {
      getAddress(): Promise<{ address: string }>;
      signTransaction(xdr: string, options: { networkPassphrase: string }): Promise<{ signedTxXdr: string }>;
    };
  }
}

export function freighterWallet(): BrowserWallet | null {
  if (typeof window === "undefined" || !window.freighterApi) return null;
  const wallet = window.freighterApi;
  return {
    async getAddress() { return (await wallet.getAddress()).address; },
    async signTransaction(input) {
      const result = await wallet.signTransaction(input.xdr, { networkPassphrase: input.networkPassphrase });
      return { signedXdr: result.signedTxXdr };
    },
  };
}
