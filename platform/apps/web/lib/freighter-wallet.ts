export type FreighterWallet = Readonly<{
  address(): Promise<string>;
  sign(xdr: string, networkPassphrase: string): Promise<string>;
}>;

declare global {
  interface Window {
    freighterApi?: {
      getAddress(): Promise<{ address: string }>;
      signTransaction(xdr: string, options: { networkPassphrase: string }): Promise<{ signedTxXdr: string }>;
    };
  }
}

export function browserWallet(): FreighterWallet | null {
  if (typeof window === "undefined" || !window.freighterApi) return null;
  const freighter = window.freighterApi;
  return {
    async address() { return (await freighter.getAddress()).address; },
    async sign(xdr, networkPassphrase) { return (await freighter.signTransaction(xdr, { networkPassphrase })).signedTxXdr; },
  };
}
