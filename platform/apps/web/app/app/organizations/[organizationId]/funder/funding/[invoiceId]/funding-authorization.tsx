"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { FundingContext } from "@/lib/types";
import { ChainWalletAction } from "@/components/chain-wallet-action";
type Intent =
  | NonNullable<FundingContext["intent"]>
  | { id: string; state: string; version: number; transactionHash: null };
export function FundingAuthorization({
  organizationId,
  context,
}: {
  organizationId: string;
  context: FundingContext;
}) {
  const router = useRouter();
  const [intent, setIntent] = useState<Intent | null>(context.intent);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const pending =
    intent && ["signed", "submitted", "outcome_unknown"].includes(intent.state);
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(id);
  }, [pending, router]);
  useEffect(() => {
    setIntent(context.intent);
  }, [context.intent]);
  async function command(path: string, payload: object) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/backend/v1/organizations/${organizationId}/funding/${path}`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": "sandbox-csrf",
            "idempotency-key": crypto.randomUUID(),
            "x-organization-id": organizationId,
          },
          body: JSON.stringify(payload),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          VERSION_CONFLICT:
            "The funding record changed. Reload before authorizing.",
          OFFER_EXPIRED: "The accepted offer expired before funding.",
          READINESS_BLOCKED:
            "A wallet or asset readiness check is blocking funding.",
        };
        setError(
          messages[result.code] ??
            "The funding action was not recorded. Reload and retry safely.",
        );
        queueMicrotask(() => errorRef.current?.focus());
        return null;
      }
      return result;
    } catch {
      setError(
        "The funding service could not be reached. No ledger outcome is implied.",
      );
      queueMicrotask(() => errorRef.current?.focus());
      return null;
    } finally {
      setBusy(false);
    }
  }
  async function prepare() {
    const result = await command(
      `invoices/${context.invoice.id}/advance-intents`,
      {
        expectedInvoiceVersion: context.invoice.version,
        expectedOfferVersion: context.offer.version,
        disclosureAccepted: confirmed,
        disclosureVersion: context.disclosure.version,
      },
    );
    if (result) setIntent({ ...result.intent, transactionHash: null });
  }
  async function authorize() {
    if (!intent) return;
    const result = await command(
      `advance-intents/${intent.id}/authorizations`,
      {
        expectedVersion: intent.version,
        walletAuthorizationConfirmed: confirmed,
      },
    );
    if (result) {
      setIntent({ ...result.intent, transactionHash: null });
      setConfirmed(false);
      router.refresh();
    }
  }
  const reconciled = intent?.state === "reconciled";
  if (context.invoice.executionMode === "soroban")
    return <aside className="panel action-rail"><ChainWalletAction organizationId={organizationId} action="fund_and_advance" invoiceId={context.invoice.id} expectedInvoiceVersion={context.invoice.version} offerId={context.offer.id} title="Fund with your wallet" /><p className="muted">This is a real Soroban lifecycle step. The advance becomes final only after the indexed <code>advance_released_v1</code> event; the deterministic funding adapter is unavailable for this invoice.</p></aside>;
  return (
    <aside className="panel action-rail">
      <ChainWalletAction organizationId={organizationId} action="fund_and_advance" invoiceId={context.invoice.id} expectedInvoiceVersion={context.invoice.version} offerId={context.offer.id} title="Fund with your wallet" />
      <span className={reconciled ? "state success" : "badge"}>
        {intent ? intent.state.replaceAll("_", " ") : "Ready to prepare"}
      </span>
      <h2>{reconciled ? "Advance confirmed" : "Funding authorization"}</h2>
      {error && (
        <div
          className="error-summary"
          role="alert"
          tabIndex={-1}
          ref={errorRef}
        >
          <strong>Funding not recorded</strong>
          <p>{error}</p>
        </div>
      )}
      {!intent && (
        <>
          <p>
            Preparing creates an expiry-bound transaction commitment. It does
            not submit or transfer anything.
          </p>
          <label className="check-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>I acknowledge: {context.disclosure.text}</span>
          </label>
          <button
            className="button"
            type="button"
            disabled={!confirmed || busy || context.readiness.state !== "ready"}
            onClick={() => void prepare()}
          >
            {busy ? "Preparing…" : "Prepare transaction"}
          </button>
        </>
      )}
      {intent?.state === "prepared" && (
        <>
          <p>
            Review the displayed network, exact amount, destination, function,
            and envelope commitment before using the fictional wallet
            authorization.
          </p>
          <label className="check-row">
            <input
              type="checkbox"
              checked={confirmed}
              onChange={(event) => setConfirmed(event.target.checked)}
            />
            <span>I authorize this exact fictional Testnet transaction.</span>
          </label>
          <button
            className="button"
            type="button"
            disabled={!confirmed || busy}
            onClick={() => void authorize()}
          >
            {busy ? "Authorizing…" : "Authorize and submit"}
          </button>
        </>
      )}
      {pending && (
        <div className="status-stack" role="status">
          <div className="status-step current">
            <strong>
              {intent.state === "outcome_unknown"
                ? "Looking up prior submission"
                : "Submission in progress"}
            </strong>
            <p>
              {intent.state === "outcome_unknown"
                ? "No replacement will be created until the original outcome is known."
                : "The worker is confirming, indexing, and reconciling the exact transaction hash."}
            </p>
          </div>
          <button
            className="button secondary"
            type="button"
            onClick={() => router.refresh()}
          >
            Refresh status
          </button>
        </div>
      )}
      {reconciled && (
        <>
          <p role="status">
            The deterministic sandbox transaction was confirmed, indexed, and
            reconciled. The seller advance is now recorded as released.
          </p>
          {context.intent?.transactionHash && (
            <>
              <span className="field-label">Transaction hash</span>
              <code className="hash">{context.intent.transactionHash}</code>
            </>
          )}
          <a
            className="button"
            href={`/app/organizations/${organizationId}/funder/opportunities`}
          >
            Return to opportunities
          </a>
        </>
      )}
    </aside>
  );
}
