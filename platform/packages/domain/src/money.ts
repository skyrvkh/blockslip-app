export type AssetIdentity = Readonly<{
  code: string;
  contractId: string;
  decimals: number;
  network: "local" | "testnet";
}>;

export type Money = Readonly<{
  amount: bigint;
  asset: AssetIdentity;
}>;

export class DomainInvariantError extends Error {
  public constructor(
    public readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "DomainInvariantError";
  }
}

export function assertSameAsset(...values: Money[]): void {
  const [first, ...rest] = values;
  if (!first) throw new DomainInvariantError("ASSET_REQUIRED", "At least one monetary value is required");
  for (const value of rest) {
    if (
      value.asset.contractId !== first.asset.contractId ||
      value.asset.network !== first.asset.network ||
      value.asset.decimals !== first.asset.decimals
    ) {
      throw new DomainInvariantError("ASSET_MISMATCH", "All monetary values must use the same asset identity");
    }
  }
}

export function money(amount: bigint, asset: AssetIdentity): Money {
  return Object.freeze({ amount, asset });
}

export function formatMoney(value: Money): string {
  const negative = value.amount < 0n;
  const absolute = negative ? -value.amount : value.amount;
  const scale = 10n ** BigInt(value.asset.decimals);
  const units = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(value.asset.decimals, "0").replace(/0+$/, "");
  const decimal = fraction.length > 0 ? `${units}.${fraction}` : units.toString();
  return `${negative ? "-" : ""}${decimal} ${value.asset.code}`;
}
