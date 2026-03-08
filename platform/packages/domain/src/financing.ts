import { assertSameAsset, DomainInvariantError, money, type Money } from "./money.js";

export type FinancingTerms = Readonly<{
  invoiceAmount: Money;
  advanceAmount: Money;
  funderRepaymentAmount: Money;
  platformFeeAmount: Money;
  dueAt: Date;
}>;

export type RepaymentWaterfall = Readonly<{
  received: Money;
  funderPaid: Money;
  platformPaid: Money;
  sellerResidualPaid: Money;
  unapplied: Money;
}>;

function minimum(left: bigint, right: bigint): bigint {
  return left < right ? left : right;
}

export function validateFinancingTerms(terms: FinancingTerms, now = new Date()): void {
  assertSameAsset(terms.invoiceAmount, terms.advanceAmount, terms.funderRepaymentAmount, terms.platformFeeAmount);
  if (terms.invoiceAmount.amount <= 0n) throw new DomainInvariantError("INVOICE_AMOUNT_INVALID", "Invoice amount must be positive");
  if (terms.advanceAmount.amount <= 0n || terms.advanceAmount.amount > terms.invoiceAmount.amount) {
    throw new DomainInvariantError("ADVANCE_AMOUNT_INVALID", "Advance must be positive and no greater than invoice amount");
  }
  if (terms.funderRepaymentAmount.amount < terms.advanceAmount.amount) {
    throw new DomainInvariantError("FUNDER_REPAYMENT_INVALID", "Funder repayment cannot be less than the advance");
  }
  if (terms.platformFeeAmount.amount < 0n) throw new DomainInvariantError("PLATFORM_FEE_INVALID", "Platform fee cannot be negative");
  if (terms.funderRepaymentAmount.amount + terms.platformFeeAmount.amount > terms.invoiceAmount.amount) {
    throw new DomainInvariantError("NEGATIVE_SELLER_RESIDUAL", "Funder repayment and platform fee cannot exceed invoice amount");
  }
  if (terms.dueAt.getTime() <= now.getTime()) throw new DomainInvariantError("DUE_DATE_INVALID", "Due date must be in the future");
}

export function allocateRepayment(received: Money, terms: FinancingTerms): RepaymentWaterfall {
  validateFinancingTerms(terms, new Date(0));
  assertSameAsset(received, terms.invoiceAmount);
  if (received.amount < 0n) throw new DomainInvariantError("REPAYMENT_AMOUNT_INVALID", "Repayment cannot be negative");

  const accepted = minimum(received.amount, terms.invoiceAmount.amount);
  const funder = minimum(accepted, terms.funderRepaymentAmount.amount);
  const afterFunder = accepted - funder;
  const platform = minimum(afterFunder, terms.platformFeeAmount.amount);
  const seller = afterFunder - platform;
  const unapplied = received.amount - accepted;
  const distributed = funder + platform + seller;
  if (distributed !== accepted || distributed + unapplied !== received.amount) {
    throw new DomainInvariantError("WATERFALL_NOT_CONSERVED", "Repayment waterfall must conserve every base unit");
  }

  const asset = received.asset;
  return Object.freeze({
    received,
    funderPaid: money(funder, asset),
    platformPaid: money(platform, asset),
    sellerResidualPaid: money(seller, asset),
    unapplied: money(unapplied, asset),
  });
}
