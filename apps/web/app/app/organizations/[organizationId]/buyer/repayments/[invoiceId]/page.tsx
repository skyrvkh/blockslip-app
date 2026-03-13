import { apiGet } from "@/lib/api";
import type { RepaymentContext } from "@/lib/types";
import { RepaymentAuthorization } from "./repayment-authorization";

export const dynamic = "force-dynamic";
export const metadata = { title: "Repay financed invoice" };

export default async function RepaymentPage({
  params,
}: {
  params: Promise<{ organizationId: string; invoiceId: string }>;
}) {
  const { organizationId, invoiceId } = await params;
  const context = await apiGet<RepaymentContext>(
    `/v1/organizations/${organizationId}/repayments/invoices/${invoiceId}/context`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Buyer payments / {context.invoice.reference}</p>
          <h1>Repay financed invoice</h1>
          <p className="muted">
            Pay this fictional receivable into its bound Testnet contract and
            review the exact allocation before authorization.
          </p>
        </div>
        <span className="network">Deterministic Testnet adapter</span>
      </div>
      <div className="review-grid">
        <div className="review-sections">
          <section className="panel">
            <h2>Payment instruction</h2>
            <dl className="detail-grid">
              <div>
                <dt>Payee</dt>
                <dd>{context.invoice.sellerDisplayLabel}</dd>
              </div>
              <div>
                <dt>Invoice amount</dt>
                <dd className="money">{money(context.invoice.amountBaseUnits, context)} {context.invoice.assetCode}</dd>
              </div>
              <div>
                <dt>Payment reference</dt>
                <dd className="hash">{context.instruction.paymentReference}</dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>Stellar Testnet</dd>
              </div>
              <div>
                <dt>From buyer wallet</dt>
                <dd className="hash">{context.instruction.payerAddress}</dd>
              </div>
              <div>
                <dt>To invoice contract</dt>
                <dd className="hash">{context.instruction.destinationContractAddress}</dd>
              </div>
            </dl>
          </section>
          <section className="panel">
            <h2>Settlement progress</h2>
            <div className="settlement-progress" role="group" aria-label="Settlement totals">
              <Metric label="Received" value={context.totals.totalRepaid} context={context} />
              <Metric label="Outstanding" value={context.totals.outstanding} context={context} />
              <Metric label="Funder principal" value={context.totals.principalPaid} context={context} />
              <Metric label="Funder return" value={context.totals.financingChargePaid} context={context} />
              <Metric label="Platform fee" value={context.totals.platformFeePaid} context={context} />
              <Metric label="Seller residual" value={context.totals.sellerResidualPaid} context={context} />
            </div>
          </section>
          <section className="panel">
            <h2>Repayment history</h2>
            {context.repayments.length === 0 ? (
              <p className="muted">No repayment transaction has been prepared.</p>
            ) : (
              <ol className="repayment-history">
                {context.repayments.map((repayment) => (
                  <li key={repayment.id}>
                    <div>
                      <strong>{money(repayment.acceptedAmount, context)} {context.invoice.assetCode}</strong>
                      <span className="muted">Prepared {new Date(repayment.createdAt).toLocaleString()}</span>
                    </div>
                    <span className={repayment.state === "reconciled" ? "state success" : "state warning"}>
                      {repayment.state.replaceAll("_", " ")}
                    </span>
                    {repayment.transactionHash && <code className="hash">{repayment.transactionHash}</code>}
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
        <RepaymentAuthorization organizationId={organizationId} context={context} />
      </div>
    </>
  );
}

function Metric({ label, value, context }: { label: string; value: string; context: RepaymentContext }) {
  return <div><span className="muted">{label}</span><strong className="money">{money(value, context)} {context.invoice.assetCode}</strong></div>;
}

function money(value: string, context: RepaymentContext) {
  const decimals = context.invoice.assetDecimals;
  const raw = value.padStart(decimals + 1, "0");
  return `${raw.slice(0, -decimals) || "0"}.${raw.slice(-decimals)}`;
}
