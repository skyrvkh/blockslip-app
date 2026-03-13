"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { RepaymentContext, RepaymentRecord } from "@/lib/types";
import { ChainWalletAction } from "@/components/chain-wallet-action";

type ActiveRepayment = Pick<RepaymentRecord, "id" | "state" | "version">;

export function RepaymentAuthorization({
  organizationId,
  context,
}: {
  organizationId: string;
  context: RepaymentContext;
}) {
  const router = useRouter();
  const activeFromContext = context.repayments.find((item) =>
    ["prepared", "signed", "submitted", "outcome_unknown"].includes(item.state),
  );
  const [active, setActive] = useState<ActiveRepayment | null>(
    activeFromContext ?? null,
  );
  const [amount, setAmount] = useState(() =>
    formatBaseUnits(context.totals.outstanding, context.invoice.assetDecimals),
  );
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const pending =
    active && ["signed", "submitted", "outcome_unknown"].includes(active.state);
  const settled = context.totals.outstanding === "0";
  const preview = useMemo(
    () => allocationPreview(amount, context),
    [amount, context],
  );

  useEffect(() => {
    setActive(activeFromContext ?? null);
  }, [activeFromContext?.id, activeFromContext?.state, activeFromContext?.version]);
  useEffect(() => {
    if (!pending) return;
    const id = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(id);
  }, [pending, router]);

  async function command(path: string, payload: object) {
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/backend/v1/organizations/${organizationId}/repayments/${path}`,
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
          VERSION_CONFLICT: "The invoice changed. Reload before preparing payment.",
          REPAYMENT_STATE_CONFLICT: "Another payment is active or the invoice can no longer accept repayment.",
          INSTRUCTION_EXPIRED: "This payment instruction expired. Contact the servicer for a replacement.",
        };
        setError(messages[result.code] ?? "The repayment action was not recorded. Reload and retry safely.");
        queueMicrotask(() => errorRef.current?.focus());
        return null;
      }
      return result;
    } catch {
      setError("The repayment service could not be reached. No ledger outcome is implied.");
      queueMicrotask(() => errorRef.current?.focus());
      return null;
    } finally {
      setBusy(false);
    }
  }

  async function prepare() {
    if (!preview) {
      setError(`Enter a positive ${context.invoice.assetCode} amount with no more than ${context.invoice.assetDecimals} decimal places.`);
      queueMicrotask(() => errorRef.current?.focus());
      return;
    }
    const result = await command(`invoices/${context.invoice.id}/intents`, {
      expectedInvoiceVersion: context.invoice.version,
      requestedAmount: preview.requested.toString(),
      disclosureAccepted: confirmed,
      disclosureVersion: context.disclosure.version,
    });
    if (result) setActive(result.repayment);
  }

  async function authorize() {
    if (!active) return;
    const result = await command(`intents/${active.id}/authorizations`, {
      expectedVersion: active.version,
      walletAuthorizationConfirmed: confirmed,
    });
    if (result) {
      setActive(result.repayment);
      setConfirmed(false);
      router.refresh();
    }
  }

  if (context.invoice.executionMode === "soroban")
    return <aside className="panel action-rail"><ChainWalletAction organizationId={organizationId} action="repay" invoiceId={context.invoice.id} expectedInvoiceVersion={context.invoice.version} offerId={context.offer.id} requestedAmount={context.totals.outstanding} title="Repay with your wallet" {...(context.totals.outstanding === context.invoice.amountBaseUnits ? {} : { disabledReason: "The real-chain sandbox accepts one full repayment only." })} /><p className="muted">The repayment is allocated by the invoice contract and becomes final only after the indexed <code>repayment_allocated_v1</code> event. The deterministic repayment adapter is unavailable for this invoice.</p></aside>;

  return (
    <aside className="panel action-rail">
      <ChainWalletAction organizationId={organizationId} action="repay" invoiceId={context.invoice.id} expectedInvoiceVersion={context.invoice.version} offerId={context.offer.id} requestedAmount={context.totals.outstanding} title="Repay with your wallet" {...(context.totals.outstanding===context.invoice.amountBaseUnits?{}:{disabledReason:"The real-chain sandbox accepts one full repayment only; use the legacy fixture to demonstrate partial repayments."})} />
      <span className={settled ? "state success" : active ? "state warning" : "badge"}>
        {settled ? "settled" : active ? active.state.replaceAll("_", " ") : "Payment ready"}
      </span>
      <h2>{settled ? "Invoice settled" : "Authorize repayment"}</h2>
      {error && (
        <div className="error-summary" role="alert" tabIndex={-1} ref={errorRef}>
          <strong>Repayment not recorded</strong>
          <p>{error}</p>
        </div>
      )}
      {!settled && !active && (
        <>
          <div className="field">
            <label htmlFor="repaymentAmount">Repayment amount</label>
            <div className="amount-control">
              <input
                className="input money"
                id="repaymentAmount"
                inputMode="decimal"
                value={amount}
                onChange={(event) => setAmount(event.target.value)}
                aria-describedby="repayment-help"
              />
              <span>{context.invoice.assetCode}</span>
            </div>
            <span className="field-help" id="repayment-help">
              Outstanding: {formatBaseUnits(context.totals.outstanding, context.invoice.assetDecimals)} {context.invoice.assetCode}. Excess is capped, never overpaid.
            </span>
          </div>
          {preview && (
            <section className="allocation-preview" aria-labelledby="allocation-heading">
              <h3 id="allocation-heading">Exact allocation preview</h3>
              {preview.requested > preview.accepted && <p className="cap-notice">Requested amount capped to the outstanding invoice balance.</p>}
              <Allocation label="Accepted payment" value={preview.accepted} context={context} />
              <Allocation label="Funder principal" value={preview.principal} context={context} />
              <Allocation label="Funder return" value={preview.charge} context={context} />
              <Allocation label="Platform fee" value={preview.fee} context={context} />
              <Allocation label="Seller residual" value={preview.residual} context={context} />
            </section>
          )}
          <label className="check-row">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>I acknowledge: {context.disclosure.text}</span>
          </label>
          <button className="button" type="button" disabled={!confirmed || !preview || busy} onClick={() => void prepare()}>
            {busy ? "Preparing…" : "Prepare repayment"}
          </button>
        </>
      )}
      {active?.state === "prepared" && (
        <>
          <p>Review the exact amount, reference, Testnet network, contract destination, and allocation before authorizing.</p>
          <label className="check-row">
            <input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} />
            <span>I authorize this exact fictional Testnet repayment.</span>
          </label>
          <button className="button" type="button" disabled={!confirmed || busy} onClick={() => void authorize()}>
            {busy ? "Authorizing…" : "Authorize and submit repayment"}
          </button>
        </>
      )}
      {pending && (
        <div className="status-stack" role="status">
          <div className="status-step current">
            <strong>{active.state === "outcome_unknown" ? "Recovering prior submission" : "Repayment in progress"}</strong>
            <p>{active.state === "outcome_unknown" ? "The original transaction is being resolved before any retry." : "The worker is confirming, indexing, allocating, and reconciling this payment."}</p>
          </div>
          <button className="button secondary" type="button" onClick={() => router.refresh()}>Refresh status</button>
        </div>
      )}
      {settled && (
        <div role="status">
          <p>The invoice is fully repaid and the deterministic waterfall has been reconciled exactly once.</p>
          <dl className="final-waterfall">
            <AllocationTerm label="Funder receives" value={BigInt(context.totals.principalPaid) + BigInt(context.totals.financingChargePaid)} context={context} />
            <AllocationTerm label="Platform receives" value={BigInt(context.totals.platformFeePaid)} context={context} />
            <AllocationTerm label="Seller receives" value={BigInt(context.totals.sellerResidualPaid)} context={context} />
          </dl>
        </div>
      )}
    </aside>
  );
}

function allocationPreview(display: string, context: RepaymentContext) {
  const requested = parseDisplay(display, context.invoice.assetDecimals);
  if (requested === null || requested <= 0n) return null;
  const accepted = min(requested, BigInt(context.totals.outstanding));
  const principal = min(accepted, BigInt(context.offer.advancePrincipal) - BigInt(context.totals.principalPaid));
  const afterPrincipal = accepted - principal;
  const chargeTarget = BigInt(context.offer.funderRepayment) - BigInt(context.offer.advancePrincipal);
  const charge = min(afterPrincipal, chargeTarget - BigInt(context.totals.financingChargePaid));
  const afterCharge = afterPrincipal - charge;
  const fee = min(afterCharge, BigInt(context.offer.platformFee) - BigInt(context.totals.platformFeePaid));
  return { requested, accepted, principal, charge, fee, residual: afterCharge - fee };
}

function parseDisplay(value: string, decimals: number): bigint | null {
  const normalized = value.trim().replaceAll(",", "");
  if (!/^\d+(\.\d*)?$/.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) return null;
  return BigInt(whole!) * 10n ** BigInt(decimals) + BigInt(fraction.padEnd(decimals, "0") || "0");
}

function min(left: bigint, right: bigint) { return left < right ? left : right; }
function formatBaseUnits(value: string | bigint, decimals: number) {
  const raw = String(value).padStart(decimals + 1, "0");
  return `${raw.slice(0, -decimals) || "0"}.${raw.slice(-decimals)}`;
}
function Allocation({ label, value, context }: { label: string; value: bigint; context: RepaymentContext }) {
  return <div><span>{label}</span><strong className="money">{formatBaseUnits(value, context.invoice.assetDecimals)} {context.invoice.assetCode}</strong></div>;
}
function AllocationTerm({ label, value, context }: { label: string; value: bigint; context: RepaymentContext }) {
  return <div><dt>{label}</dt><dd className="money">{formatBaseUnits(value, context.invoice.assetDecimals)} {context.invoice.assetCode}</dd></div>;
}
