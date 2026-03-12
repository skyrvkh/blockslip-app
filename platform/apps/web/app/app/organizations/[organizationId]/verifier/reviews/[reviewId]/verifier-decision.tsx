"use client";

import { useEffect, useRef, useState } from "react";
import { ChainWalletAction } from "@/components/chain-wallet-action";
import type { VerificationReviewContext } from "@/lib/types";

export function VerifierDecision({ organizationId, context }: { organizationId: string; context: VerificationReviewContext }) {
  const [state, setState] = useState(context.review.state);
  const [version, setVersion] = useState(context.review.version);
  const [assignment, setAssignment] = useState(context.review.assignment);
  const [decision, setDecision] = useState<"approve" | "reject">("approve");
  const [reason, setReason] = useState("evidence_verified");
  const [busy, setBusy] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const base = `/api/backend/v1/organizations/${organizationId}/verification/reviews/${context.review.id}`;
  const isSoroban = context.invoice.executionMode === "soroban";
  useEffect(() => setHydrated(true), []);

  async function command(path: string, payload: object) {
    setBusy(true); setError(null);
    try {
      const response = await fetch(`${base}/${path}`, { method: "POST", headers: { "content-type": "application/json", "x-csrf-token": "sandbox-csrf", "idempotency-key": crypto.randomUUID(), "x-organization-id": organizationId }, body: JSON.stringify(payload) });
      const result = await response.json();
      if (!response.ok) {
        setError(result.code === "VERSION_CONFLICT" ? "The review changed. Reload before acting." : "The action was not recorded. Reload the current review and try again safely.");
        queueMicrotask(() => errorRef.current?.focus());
        return null;
      }
      return result;
    } catch {
      setError("The verification service could not be reached. No action is implied.");
      queueMicrotask(() => errorRef.current?.focus());
      return null;
    } finally { setBusy(false); }
  }

  async function claim() {
    const result = await command("claim", { expectedVersion: version });
    if (result) { setState(result.review.state); setVersion(result.review.version); setAssignment("assigned_to_me"); }
  }
  async function decide(event: React.FormEvent) {
    event.preventDefault();
    const reasonCode = decision === "approve" ? "evidence_verified" : reason;
    const result = await command("decisions", { expectedVersion: version, decision, reasonCode });
    if (result) { setState(result.review.state); setVersion(result.review.version); }
  }

  const completed = state === "approved" || state === "rejected";
  const decisionControls = <><label className="check-row"><input type="radio" name="decision" checked={decision === "approve"} onChange={() => setDecision("approve")} />Approve verified snapshot</label><label className="check-row"><input type="radio" name="decision" checked={decision === "reject"} onChange={() => setDecision("reject")} />Reject invoice</label>{decision === "reject" && <div className="field"><label htmlFor="reason">Rejection reason</label><select className="select" id="reason" value={reason} onChange={event => setReason(event.target.value)}><option value="evidence_mismatch">Evidence mismatch</option><option value="invoice_invalid">Invoice invalid</option><option value="buyer_unconfirmed">Buyer unconfirmed</option><option value="other">Other policy reason</option></select></div>}</>;

  return <div className="review-grid"><div className="review-sections">
    {error && <div className="error-summary" role="alert" tabIndex={-1} ref={errorRef}><strong>Action not recorded</strong><p>{error}</p></div>}
    <section className="panel"><h2>Invoice and counterparties</h2><dl className="detail-grid"><div><dt>Seller</dt><dd>{context.invoice.sellerDisplayLabel}</dd></div><div><dt>Buyer</dt><dd>{context.invoice.buyerDisplayLabel}</dd></div><div><dt>Amount</dt><dd className="money">{context.invoice.amount.display} {context.invoice.amount.assetCode}</dd></div><div><dt>Due date</dt><dd>{context.invoice.dueDate}</dd></div></dl></section>
    <section className="panel"><h2>Frozen evidence version {context.evidence.version}</h2><ul className="file-list">{context.evidence.documents.map(file => <li key={file.id}><div><strong>{file.displayName}</strong><span className="muted">{file.category.replaceAll("_", " ")} · {(file.sizeBytes / 1024).toFixed(1)} KiB</span></div><span className="state success">{file.scanStatus}</span></li>)}</ul></section>
    <section className="panel"><h2>Verification boundary</h2><p>Confirm document existence, submitted terms, counterparty metadata, due date plausibility, and duplicate-screening outcome. Do not treat this sandbox decision as legal enforceability or investment advice.</p></section>
  </div><aside className="panel action-rail"><span className="badge">{assignment.replaceAll("_", " ")}</span><h2>{completed ? `Review ${state}` : "Review action"}</h2>{state === "pending" && <button className="button" type="button" disabled={busy || !hydrated} onClick={() => void claim()}>{busy ? "Claiming…" : "Claim review"}</button>}{state === "in_review" && isSoroban && <><fieldset disabled={busy || !hydrated}><legend>Decision</legend>{decisionControls}</fieldset><ChainWalletAction organizationId={organizationId} action={decision === "approve" ? "verify" : "reject"} invoiceId={context.invoice.id} expectedInvoiceVersion={context.invoice.version} title={decision === "approve" ? "Approve with your wallet" : "Reject with your wallet"} /><p className="muted">The lifecycle state changes only after the signed Stellar transaction is indexed. The deterministic decision endpoint is disabled for this invoice.</p></>}{state === "in_review" && !isSoroban && <form onSubmit={decide}><fieldset disabled={busy || !hydrated}><legend>Decision</legend>{decisionControls}<button className="button" type="submit">{busy ? "Recording…" : "Record decision"}</button></fieldset></form>}{completed && <p role="status">The immutable decision was recorded. Invoice state: <strong>{state === "approved" ? "verified" : "rejected"}</strong>.</p>}<a className="button secondary" href={`/app/organizations/${organizationId}/verifier/reviews`}>Back to queue</a></aside></div>;
}
