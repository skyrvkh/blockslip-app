"use client";

import { useRef, useState } from "react";
import { ChainWalletAction } from "@/components/chain-wallet-action";
import type { FinancingOffer, SellerOffersContext } from "@/lib/types";

function format(base: string, decimals: number) {
  const raw = base.padStart(decimals + 1, "0");
  return `${raw.slice(0, -decimals) || "0"}.${raw.slice(-decimals)}`;
}

export function OfferComparison({
  organizationId,
  context,
}: {
  organizationId: string;
  context: SellerOffersContext;
}) {
  const [selected, setSelected] = useState<FinancingOffer | null>(
    context.offers.find((offer) => offer.state === "accepted") ?? null,
  );
  const [acceptedDisclosure, setAcceptedDisclosure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(
    context.invoice.state === "offer_accepted",
  );
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);
  const active = context.offers.filter(
    (offer) => offer.state === "active" || offer.state === "accepted",
  );
  const isSoroban = context.invoice.executionMode === "soroban";

  async function accept() {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(
        `/api/backend/v1/organizations/${organizationId}/invoices/${context.invoice.id}/offers/${selected.id}/acceptance`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-csrf-token": "sandbox-csrf",
            "idempotency-key": crypto.randomUUID(),
            "x-organization-id": organizationId,
          },
          body: JSON.stringify({
            expectedInvoiceVersion: context.invoice.version,
            expectedOfferVersion: selected.version,
            termsCommitment: selected.termsCommitment,
            disclosureAccepted: acceptedDisclosure,
            disclosureVersion: context.disclosure.version,
          }),
        },
      );
      const result = await response.json();
      if (!response.ok) {
        const messages: Record<string, string> = {
          VERSION_CONFLICT:
            "The invoice or offer changed. Reload before accepting.",
          OFFER_EXPIRED: "This offer expired and cannot be accepted.",
          EXPOSURE_LIMIT_EXCEEDED:
            "The funder no longer has enough available exposure.",
        };
        setError(
          messages[result.code] ??
            "Acceptance was not recorded. Reload and retry safely.",
        );
        queueMicrotask(() => errorRef.current?.focus());
        return;
      }
      setComplete(true);
    } catch {
      setError(
        "The financing service could not be reached. No acceptance is implied.",
      );
      queueMicrotask(() => errorRef.current?.focus());
    } finally {
      setBusy(false);
    }
  }

  if (active.length === 0)
    return (
      <section className="panel empty">
        <h2>No active offers</h2>
        <p className="muted">
          Eligible funder offers will appear here until they expire or are
          withdrawn.
        </p>
      </section>
    );
  return (
    <div className="review-grid">
      <section className="offer-list" aria-label="Available financing offers">
        {active.map((offer) => (
          <article
            className={`panel offer-card ${selected?.id === offer.id ? "selected" : ""}`}
            key={offer.id}
          >
            <div className="offer-heading">
              <div>
                <span className="badge">{offer.state}</span>
                <h2>{offer.funderDisplayLabel}</h2>
              </div>
              <label className="select-offer">
                <input
                  type="radio"
                  name="offer"
                  checked={selected?.id === offer.id}
                  disabled={complete}
                  onChange={() => setSelected(offer)}
                />
                Select offer
              </label>
            </div>
            <dl className="waterfall">
              <div className="waterfall-row">
                <dt>Advance to seller</dt>
                <dd className="money">
                  {format(offer.advanceAmount, context.invoice.assetDecimals)}{" "}
                  {context.invoice.assetCode}
                </dd>
              </div>
              <div className="waterfall-row">
                <dt>Funder receives on repayment</dt>
                <dd className="money">
                  {format(
                    offer.funderRepaymentAmount,
                    context.invoice.assetDecimals,
                  )}{" "}
                  {context.invoice.assetCode}
                </dd>
              </div>
              <div className="waterfall-row">
                <dt>Platform fee</dt>
                <dd className="money">
                  {format(
                    offer.platformFeeAmount,
                    context.invoice.assetDecimals,
                  )}{" "}
                  {context.invoice.assetCode}
                </dd>
              </div>
              <div className="waterfall-row seller-residual">
                <dt>Seller residual</dt>
                <dd className="money">
                  {format(
                    offer.sellerResidualAmount,
                    context.invoice.assetDecimals,
                  )}{" "}
                  {context.invoice.assetCode}
                </dd>
              </div>
            </dl>
            <p className="muted">
              Expires {new Date(offer.expiresAt).toLocaleString()}
            </p>
          </article>
        ))}
      </section>
      <aside className="panel action-rail">
        <span className={complete ? "state success" : "badge"}>
          {complete ? "Offer accepted" : "Seller decision"}
        </span>
        <h2>{complete ? "Terms locked" : "Accept selected offer"}</h2>
        {error && (
          <div
            className="error-summary"
            role="alert"
            tabIndex={-1}
            ref={errorRef}
          >
            <strong>Acceptance not recorded</strong>
            <p>{error}</p>
          </div>
        )}
        {complete && selected ? (
          <>
            <p role="status">
              The accepted terms and exposure reservation are locked for the
              next funding step.
            </p>
            <div className="waterfall-preview">
              <span>Seller receives now</span>
              <strong className="money">
                {format(selected.advanceAmount, context.invoice.assetDecimals)}{" "}
                {context.invoice.assetCode}
              </strong>
            </div>
            <a className="button" href={`/app/organizations/${selected.funderOrganizationId}/funder/funding/${context.invoice.id}`}>Continue to funding authorization</a>
          </>
        ) : selected && isSoroban ? (
          <>
            <p>
              Accept the selected terms, then sign the exact on-chain
              acceptance with your browser wallet.
            </p>
            <label className="check-row">
              <input
                type="checkbox"
                checked={acceptedDisclosure}
                onChange={(event) =>
                  setAcceptedDisclosure(event.target.checked)
                }
              />
              <span>
                I accept the selected terms and acknowledge: {" "}
                {context.disclosure.text}
              </span>
            </label>
            <ChainWalletAction
              organizationId={organizationId}
              action="accept_offer"
              invoiceId={context.invoice.id}
              offerId={selected.id}
              expectedInvoiceVersion={context.invoice.version}
              title="Accept with your wallet"
              disabledReason={acceptedDisclosure ? undefined : "Acknowledge the fictional Testnet terms before preparing the acceptance."}
            />
            <p className="muted">
              The deterministic acceptance endpoint is disabled for this
              Soroban invoice.
            </p>
          </>
        ) : (
          <>
            <p>
              Select one offer and confirm the exact terms. Other active offers
              will be superseded atomically.
            </p>
            <label className="check-row">
              <input
                type="checkbox"
                checked={acceptedDisclosure}
                onChange={(event) =>
                  setAcceptedDisclosure(event.target.checked)
                }
              />
              <span>
                I accept the selected terms and acknowledge:{" "}
                {context.disclosure.text}
              </span>
            </label>
            <button
              className="button"
              type="button"
              disabled={!selected || !acceptedDisclosure || busy}
              onClick={() => void accept()}
            >
              {busy ? "Accepting offer…" : "Accept selected offer"}
            </button>
          </>
        )}
        <a
          className="button secondary"
          href={`/app/organizations/${organizationId}/seller/invoices/${context.invoice.id}`}
        >
          Back to invoice
        </a>
      </aside>
    </div>
  );
}
