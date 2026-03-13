import { apiGet } from "@/lib/api";
import type { FundingContext } from "@/lib/types";
import { FundingAuthorization } from "./funding-authorization";

export const dynamic = "force-dynamic";
export const metadata = { title: "Fund and release advance" };
export default async function FundingPage({
  params,
}: {
  params: Promise<{ organizationId: string; invoiceId: string }>;
}) {
  const { organizationId, invoiceId } = await params;
  const context = await apiGet<FundingContext>(
    `/v1/organizations/${organizationId}/funding/invoices/${invoiceId}/advance-context`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Funding / {context.invoice.reference}</p>
          <h1>Fund and release advance</h1>
          <p className="muted">
            Authorize one atomic contract action that transfers the exact
            fictional advance to the seller.
          </p>
        </div>
        <span className="network">Testnet sandbox adapter</span>
      </div>
      <div className="review-grid">
        <div className="review-sections">
          <section className="panel">
            <h2>Human-readable transaction</h2>
            <dl className="detail-grid">
              <div>
                <dt>Purpose</dt>
                <dd>Fund accepted invoice and release advance</dd>
              </div>
              <div>
                <dt>Amount</dt>
                <dd className="money">
                  {format(
                    context.offer.advanceAmount,
                    context.invoice.assetDecimals,
                  )}{" "}
                  {context.invoice.assetCode}
                </dd>
              </div>
              <div>
                <dt>From</dt>
                <dd className="hash">{context.readiness.funderAddress}</dd>
              </div>
              <div>
                <dt>To</dt>
                <dd className="hash">{context.readiness.sellerAddress}</dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>Stellar Testnet · deterministic sandbox ledger</dd>
              </div>
              <div>
                <dt>Contract function</dt>
                <dd className="hash">{context.contract.atomicFunction}</dd>
              </div>
            </dl>
          </section>
          <section className="panel">
            <h2>Account and asset readiness</h2>
            <ul className="readiness-list">
              {context.readiness.checks.map((check) => (
                <li key={check.code}>{check.label}</li>
              ))}
            </ul>
            <p className="muted">
              Observed {new Date(context.readiness.observedAt).toLocaleString()}
            </p>
          </section>
          <section className="panel">
            <h2>Advanced contract details</h2>
            <dl>
              <dt>Optimized Wasm SHA-256</dt>
              <dd className="hash">{context.contract.wasmHash}</dd>
              {context.intent && (
                <>
                  <dt>Envelope commitment</dt>
                  <dd className="hash">{context.intent.envelopeHash}</dd>
                  <dt>Simulation validity</dt>
                  <dd>
                    Ledger {context.intent.simulationLedger} through{" "}
                    {context.intent.validUntilLedger}
                  </dd>
                </>
              )}
            </dl>
          </section>
        </div>
        <FundingAuthorization
          organizationId={organizationId}
          context={context}
        />
      </div>
    </>
  );
}
function format(base: string, decimals: number) {
  const raw = base.padStart(decimals + 1, "0");
  return `${raw.slice(0, -decimals) || "0"}.${raw.slice(-decimals)}`;
}
