import { apiGet } from "@/lib/api";
import type { OpportunityQueue } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Financing opportunities" };

function amount(base: string, decimals = 7) {
  const padded = base.padStart(decimals + 1, "0");
  return `${padded.slice(0, -decimals) || "0"}${decimals ? `.${padded.slice(-decimals)}` : ""}`;
}

export default async function OpportunitiesPage({
  params,
}: {
  params: Promise<{ organizationId: string }>;
}) {
  const { organizationId } = await params;
  const queue = await apiGet<OpportunityQueue>(
    `/v1/organizations/${organizationId}/funding/opportunities`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Funding / Opportunities</p>
          <h1>Verified invoice opportunities</h1>
          <p className="muted">
            Review fictional receivables eligible under your Testnet mandate.
          </p>
        </div>
        <span className="badge">
          Observed {new Date(queue.observedAt).toLocaleTimeString()}
        </span>
      </div>
      <div className="summary-grid">
        <article className="summary-card">
          <span className="muted">Eligible invoices</span>
          <strong className="summary-value">{queue.summary.eligible}</strong>
        </article>
        <article className="summary-card">
          <span className="muted">Available exposure</span>
          <strong className="summary-value money">
            {amount(queue.summary.availableExposureBaseUnits)} USDC
          </strong>
        </article>
      </div>
      {queue.items.length === 0 ? (
        <section className="panel empty">
          <h2>No eligible opportunities</h2>
          <p className="muted">
            Verified invoices will appear when they match your asset and tenor
            mandate.
          </p>
        </section>
      ) : (
        <>
          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th>Seller</th>
                  <th>Buyer</th>
                  <th>Amount</th>
                  <th>Due</th>
                  <th>Tenor</th>
                  <th>
                    <span className="sr-only">Action</span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {queue.items.map((item) => (
                  <tr key={item.invoiceId}>
                    <td>
                      <strong>{item.invoiceReference}</strong>
                    </td>
                    <td>{item.sellerDisplayLabel}</td>
                    <td>{item.buyerDisplayLabel}</td>
                    <td className="money">
                      {item.amount.display} {item.amount.assetCode}
                    </td>
                    <td>{item.dueDate}</td>
                    <td>{item.tenorDays} days</td>
                    <td>
                      <a
                        href={item.route}
                        aria-label={`Review opportunity ${item.invoiceReference}`}
                      >
                        Review
                      </a>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mobile-list">
            {queue.items.map((item) => (
              <article className="card" key={item.invoiceId}>
                <span className="badge">{item.tenorDays} days</span>
                <h2>{item.invoiceReference}</h2>
                <p>
                  {item.sellerDisplayLabel} · {item.buyerDisplayLabel}
                </p>
                <p className="money">
                  {item.amount.display} {item.amount.assetCode}
                </p>
                <a
                  className="button secondary"
                  href={item.route}
                  aria-label={`Review opportunity ${item.invoiceReference}`}
                >
                  Review opportunity
                </a>
              </article>
            ))}
          </div>
        </>
      )}
    </>
  );
}
