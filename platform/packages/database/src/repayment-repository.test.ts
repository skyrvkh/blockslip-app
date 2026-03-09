import { describe, expect, it } from "vitest";
import { allocateRepayment, RepaymentError } from "./repayment-repository.js";

const canonical = {
  invoiceAmount: 1_000n,
  advancePrincipal: 800n,
  funderRepayment: 900n,
  platformFee: 20n,
  totalRepaid: 0n,
  principalPaid: 0n,
  financingChargePaid: 0n,
  platformFeePaid: 0n,
};

describe("repayment waterfall", () => {
  it("allocates the canonical two-payment sequence exactly", () => {
    expect(allocateRepayment({ ...canonical, requested: 500n })).toEqual({
      accepted: 500n,
      principal: 500n,
      financingCharge: 0n,
      platformFee: 0n,
      sellerResidual: 0n,
    });
    expect(
      allocateRepayment({
        ...canonical,
        requested: 500n,
        totalRepaid: 500n,
        principalPaid: 500n,
      }),
    ).toEqual({
      accepted: 500n,
      principal: 300n,
      financingCharge: 100n,
      platformFee: 20n,
      sellerResidual: 80n,
    });
  });

  it("caps overpayment without allocating more than the invoice", () => {
    expect(
      allocateRepayment({ ...canonical, requested: 1_100n }).accepted,
    ).toBe(1_000n);
  });

  it("rejects non-positive and internally inconsistent values", () => {
    expect(() => allocateRepayment({ ...canonical, requested: 0n })).toThrow(
      RepaymentError,
    );
    expect(() =>
      allocateRepayment({ ...canonical, requested: 100n, principalPaid: 900n }),
    ).toThrowError(/ALLOCATION_INVARIANT_FAILED/);
  });
});
