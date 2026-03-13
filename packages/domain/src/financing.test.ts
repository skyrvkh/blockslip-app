import { describe, expect, it } from "vitest";
import { allocateRepayment, DomainInvariantError, formatMoney, money, validateFinancingTerms } from "./index.js";

const usdc = Object.freeze({
  code: "USDC",
  contractId: "CDLZFC3SYJYDLYSF5MZ4Y3QF5AQ7VJLH24S6YGX3U5K5YV2N3TESTUSDC",
  decimals: 7,
  network: "testnet" as const,
});

const terms = Object.freeze({
  invoiceAmount: money(10_000_000_000n, usdc),
  advanceAmount: money(8_000_000_000n, usdc),
  funderRepaymentAmount: money(9_000_000_000n, usdc),
  platformFeeAmount: money(200_000_000n, usdc),
  dueAt: new Date("2030-02-01T00:00:00.000Z"),
});

describe("financing terms", () => {
  it("validates the canonical 1,000 / 800 / 900 / 20 terms", () => {
    expect(() => validateFinancingTerms(terms, new Date("2030-01-01T00:00:00.000Z"))).not.toThrow();
  });

  it("rejects terms that create a negative seller residual", () => {
    expect(() => validateFinancingTerms({ ...terms, platformFeeAmount: money(1_100_000_000n, usdc) }, new Date("2030-01-01T00:00:00.000Z"))).toThrowError(
      expect.objectContaining<Partial<DomainInvariantError>>({ code: "NEGATIVE_SELLER_RESIDUAL" }),
    );
  });
});

describe("repayment waterfall", () => {
  it("allocates the exact canonical full repayment", () => {
    const result = allocateRepayment(money(10_000_000_000n, usdc), terms);
    expect(result.funderPaid.amount).toBe(9_000_000_000n);
    expect(result.platformPaid.amount).toBe(200_000_000n);
    expect(result.sellerResidualPaid.amount).toBe(800_000_000n);
    expect(result.unapplied.amount).toBe(0n);
    expect(formatMoney(result.sellerResidualPaid)).toBe("80 USDC");
  });

  it("sends first-loss partial repayment to the funder", () => {
    const result = allocateRepayment(money(5_000_000_000n, usdc), terms);
    expect(result.funderPaid.amount).toBe(5_000_000_000n);
    expect(result.platformPaid.amount).toBe(0n);
    expect(result.sellerResidualPaid.amount).toBe(0n);
  });

  it("leaves excess with the payer as unapplied", () => {
    const result = allocateRepayment(money(10_500_000_000n, usdc), terms);
    expect(result.unapplied.amount).toBe(500_000_000n);
    expect(result.funderPaid.amount + result.platformPaid.amount + result.sellerResidualPaid.amount + result.unapplied.amount).toBe(result.received.amount);
  });
});
