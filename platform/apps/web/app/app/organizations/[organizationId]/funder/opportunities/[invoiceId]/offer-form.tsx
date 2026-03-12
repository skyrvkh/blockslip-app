"use client";

import { useMemo, useRef, useState } from "react";
import { ChainWalletAction } from "@/components/chain-wallet-action";
import type { OpportunityContext } from "@/lib/types";

function format(base: bigint, decimals: number) {
  const raw = base.toString().padStart(decimals + 1, "0");
  return `${raw.slice(0, -decimals) || "0"}.${raw.slice(-decimals)}`;
}
function initialExpiry() {
  const date = new Date(Date.now() + 24 * 60 * 60 * 1000);
  date.setMinutes(date.getMinutes() - date.getTimezoneOffset());
  return date.toISOString().slice(0, 16);
}

export function OfferForm({
  organizationId,
  context,
}: {
  organizationId: string;
  context: OpportunityContext;
}) {
  const invoice = BigInt(context.opportunity.amount.baseUnits);
  const [advance, setAdvance] = useState(((invoice * 80n) / 100n).toString());
  const [repayment, setRepayment] = useState(
    ((invoice * 90n) / 100n).toString(),
  );
  const [fee, setFee] = useState(((invoice * 2n) / 100n).toString());
  const [expiresAt, setExpiresAt] = useState(initialExpiry);
  const [accepted, setAccepted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState(false);
  const [chainOfferId, setChainOfferId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const residual = useMemo(() => {
    try {
      return invoice - BigInt(repayment || "0") - BigInt(fee || "0");
    } catch {
      return -1n;
    }
  }, [fee, invoice, repayment]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/backend/v1/organizations/${organizationId}/funding/opportunities/${context.opportunity.invoiceId}/offers`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": "sandbox-csrf",
            "idempotency-key": crypto.randomUUID(),
            "x-organization-id": organizationId,
          },
          body: JSON.stringify({
            expectedInvoiceVersion: context.opportunity.invoiceVersion,
            advanceAmount: advance,
            funderRepaymentAmount: repayment,
            platformFeeAmount: fee,
            expiresAt: new Date(expiresAt).toISOString(),
            disclosureAccepted: accepted,
            disclosureVersion: context.disclosure.version,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          VERSION_CONFLICT:
            "This invoice changed. Reload the opportunity before offering.",
          TERMS_INVALID:
            "The waterfall is invalid. Repayment plus fee must leave a non-negative seller residual.",
          MANDATE_BLOCKED: "These terms exceed your active mandate.",
          EXPIRY_INVALID:
            "Choose an expiry at least five minutes away, within seven days, and before the invoice due date.",
        };
        setError(
          messages[result.code] ??
            "The offer was not recorded. Reload and retry safely.",
        );
        queueMicrotask(() => errorRef.current?.focus());
        return;
      }
      setCreated(true);
      if (context.opportunity.executionMode === "soroban")
        setChainOfferId(result.offer.id);
    } catch {
      setError(
        "The financing service could not be reached. No offer is implied.",
      );
      queueMicrotask(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  if (created && chainOfferId)
    return (
      <aside className="panel action-rail">
        <span className="badge">Real Soroban wallet</span>
        <h2>Offer terms prepared</h2>
        <p>
          The off-chain disclosure and exact terms are recorded. Sign the
          matching on-chain offer before the seller can review it.
        </p>
        <ChainWalletAction
          organizationId={organizationId}
          action="make_offer"
          invoiceId={context.opportunity.invoiceId}
          offerId={chainOfferId}
          expectedInvoiceVersion={context.opportunity.invoiceVersion}
          title="Publish offer with your wallet"
        />
      </aside>
    );
  if (created)
    return (
      <aside className="panel action-rail">
        <span className="state success">Offer created</span>
        <h2>Terms committed</h2>
        <p role="status">
          The fictional Testnet offer is now available to the seller.
        </p>
        <a
          className="button"
          href={`/app/organizations/${organizationId}/funder/opportunities`}
        >
          Return to opportunities
        </a>
      </aside>
    );
  return (
    <aside className="panel action-rail">
      <span className="badge">Exact terms</span>
      <h2>Create offer</h2>
      {error && (
        <div
          className="error-summary"
          role="alert"
          tabIndex={-1}
          ref={errorRef}
        >
          <strong>Offer not recorded</strong>
          <p>{error}</p>
        </div>
      )}
      <form onSubmit={submit}>
        <fieldset disabled={busy}>
          <legend className="sr-only">Financing terms</legend>
          <p className="field-help">
            Amounts are exact {context.opportunity.amount.assetCode} base units
            ({context.opportunity.amount.decimals} decimals).
          </p>
          <div className="field">
            <label htmlFor="advance">Advance amount</label>
            <input
              className="input"
              id="advance"
              inputMode="numeric"
              pattern="[0-9]+"
              value={advance}
              onChange={(event) => setAdvance(event.target.value.replace(/\D/g, ""))}
            />
            <span className="muted">
              {format(
                BigInt(advance || "0"),
                context.opportunity.amount.decimals,
              )}{" "}
              {context.opportunity.amount.assetCode}
            </span>
          </div>
          <div className="field">
            <label htmlFor="repayment">Funder repayment</label>
            <input
              className="input"
              id="repayment"
              inputMode="numeric"
              pattern="[0-9]+"
              value={repayment}
              onChange={(event) => setRepayment(event.target.value.replace(/\D/g, ""))}
            />
            <span className="muted">
              {format(
                BigInt(repayment || "0"),
                context.opportunity.amount.decimals,
              )}{" "}
              {context.opportunity.amount.assetCode}
            </span>
          </div>
          <div className="field">
            <label htmlFor="fee">Platform fee</label>
            <input
              className="input"
              id="fee"
              inputMode="numeric"
              pattern="[0-9]+"
              value={fee}
              onChange={(event) => setFee(event.target.value.replace(/\D/g, ""))}
            />
            <span className="muted">
              {format(BigInt(fee || "0"), context.opportunity.amount.decimals)}{" "}
              {context.opportunity.amount.assetCode}
            </span>
          </div>
          <div
            className={`waterfall-preview ${residual < 0n ? "invalid" : ""}`}
          >
            <span>Seller residual</span>
            <strong className="money">
              {residual < 0n
                ? "Invalid"
                : `${format(residual, context.opportunity.amount.decimals)} ${context.opportunity.amount.assetCode}`}
            </strong>
          </div>
          <div className="field">
            <label htmlFor="expiry">Offer expiry</label>
            <input
              className="input"
              id="expiry"
              type="datetime-local"
              value={expiresAt}
              onChange={(event) => setExpiresAt(event.target.value)}
            />
          </div>
          <label className="check-row">
            <input
              type="checkbox"
              checked={accepted}
              onChange={(event) => setAccepted(event.target.checked)}
            />
            <span>
              I accept the fictional Testnet financing disclosure:{" "}
              {context.disclosure.text}
            </span>
          </label>
          <button
            className="button"
            type="submit"
            disabled={!accepted || residual < 0n}
          >
            {busy ? "Recording offer…" : "Create financing offer"}
          </button>
        </fieldset>
      </form>
    </aside>
  );
}
