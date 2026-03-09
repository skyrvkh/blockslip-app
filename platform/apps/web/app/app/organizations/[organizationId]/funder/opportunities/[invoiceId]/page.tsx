import { apiGet } from "@/lib/api";
import type { OpportunityContext } from "@/lib/types";
import { OfferForm } from "./offer-form";

export const dynamic = "force-dynamic";
export const metadata = { title: "Create financing offer" };

export default async function OpportunityPage({
  params,
}: {
  params: Promise<{ organizationId: string; invoiceId: string }>;
}) {
  const { organizationId, invoiceId } = await params;
  const context = await apiGet<OpportunityContext>(
    `/v1/organizations/${organizationId}/funding/opportunities/${invoiceId}`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">
            Opportunities / {context.opportunity.invoiceReference}
          </p>
          <h1>Structure financing offer</h1>
          <p className="muted">
            Review the verified snapshot and commit exact integer terms.
          </p>
        </div>
        <span className="state success">Verified</span>
      </div>
      <div className="review-grid">
        <div className="review-sections">
          <section className="panel">
            <h2>Receivable snapshot</h2>
            <dl className="detail-grid">
              <div>
                <dt>Seller</dt>
                <dd>{context.opportunity.sellerDisplayLabel}</dd>
              </div>
              <div>
                <dt>Buyer</dt>
                <dd>{context.opportunity.buyerDisplayLabel}</dd>
              </div>
              <div>
                <dt>Invoice amount</dt>
                <dd className="money">
                  {context.opportunity.amount.display}{" "}
                  {context.opportunity.amount.assetCode}
                </dd>
              </div>
              <div>
                <dt>Due date</dt>
                <dd>
                  {context.opportunity.dueDate} ·{" "}
                  {context.opportunity.tenorDays} days
                </dd>
              </div>
            </dl>
          </section>
          <section className="panel">
            <h2>Mandate controls</h2>
            <dl className="detail-grid">
              <div>
                <dt>Maximum tenor</dt>
                <dd>{context.mandate.maximumTenorDays} days</dd>
              </div>
              <div>
                <dt>Available exposure</dt>
                <dd className="money">
                  {context.mandate.availableExposure} base units
                </dd>
              </div>
              <div>
                <dt>Maximum single advance</dt>
                <dd className="money">
                  {context.mandate.maximumSingleAdvance} base units
                </dd>
              </div>
              <div>
                <dt>Network</dt>
                <dd>Stellar Testnet</dd>
              </div>
            </dl>
          </section>
        </div>
        <OfferForm organizationId={organizationId} context={context} />
      </div>
    </>
  );
}
