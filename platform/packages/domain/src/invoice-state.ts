import { DomainInvariantError } from "./money.js";

export const invoiceStates = [
  "draft",
  "submitted",
  "verified",
  "rejected",
  "offer_made",
  "offer_accepted",
  "funded",
  "advanced",
  "repaid",
  "past_due",
  "defaulted",
  "settled",
  "cancelled",
] as const;

export type InvoiceState = (typeof invoiceStates)[number];

const transitions: Readonly<Record<InvoiceState, readonly InvoiceState[]>> = Object.freeze({
  draft: ["submitted", "cancelled"],
  submitted: ["verified", "rejected"],
  verified: ["offer_made", "cancelled"],
  rejected: [],
  offer_made: ["offer_accepted", "verified", "cancelled"],
  offer_accepted: ["funded", "cancelled"],
  funded: ["advanced"],
  advanced: ["repaid", "past_due"],
  repaid: ["settled"],
  past_due: ["repaid", "defaulted"],
  defaulted: ["repaid"],
  settled: [],
  cancelled: [],
});

export function canTransitionInvoice(from: InvoiceState, to: InvoiceState): boolean {
  return transitions[from].includes(to);
}

export function assertInvoiceTransition(from: InvoiceState, to: InvoiceState): void {
  if (!canTransitionInvoice(from, to)) {
    throw new DomainInvariantError("INVALID_STATE_TRANSITION", `Invoice cannot transition from ${from} to ${to}`);
  }
}
