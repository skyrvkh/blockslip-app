import { DomainInvariantError } from "./money.js";

export const invoiceStates = [
  "draft",
  "evidence_processing",
  "ready_to_submit",
  "submitted",
  "duplicate_review_required",
  "verified",
  "rejected",
  "offer_made",
  "offer_accepted",
  "funded",
  "advanced",
  "partially_repaid",
  "repaid",
  "past_due",
  "defaulted",
  "settled",
  "cancelled",
] as const;

export type InvoiceState = (typeof invoiceStates)[number];

const transitions: Readonly<Record<InvoiceState, readonly InvoiceState[]>> = Object.freeze({
  draft: ["evidence_processing", "ready_to_submit", "cancelled"],
  evidence_processing: ["ready_to_submit", "draft", "cancelled"],
  ready_to_submit: ["submitted", "duplicate_review_required", "draft", "cancelled"],
  submitted: ["verified", "rejected"],
  duplicate_review_required: ["submitted", "rejected", "cancelled"],
  verified: ["offer_made", "cancelled"],
  rejected: [],
  offer_made: ["offer_accepted", "verified", "cancelled"],
  offer_accepted: ["funded", "cancelled"],
  funded: ["advanced"],
  advanced: ["partially_repaid", "repaid", "past_due"],
  partially_repaid: ["partially_repaid", "repaid", "past_due"],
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
