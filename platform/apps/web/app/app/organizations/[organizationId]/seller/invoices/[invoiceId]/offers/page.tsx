import { apiGet } from "@/lib/api";
import type { SellerOffersContext } from "@/lib/types";
import { OfferComparison } from "./offer-comparison";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compare financing offers" };

export default async function OffersPage({
  params,
}: {
  params: Promise<{ organizationId: string; invoiceId: string }>;
}) {
  const { organizationId, invoiceId } = await params;
  const context = await apiGet<SellerOffersContext>(
    `/v1/organizations/${organizationId}/invoices/${invoiceId}/offers`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">
            Invoices / {context.invoice.reference} / Offers
          </p>
          <h1>Compare financing offers</h1>
          <p className="muted">
            Review the complete repayment waterfall before accepting one
            fictional Testnet offer.
          </p>
        </div>
        <span className="state">
          {context.invoice.state.replaceAll("_", " ")}
        </span>
      </div>
      <OfferComparison organizationId={organizationId} context={context} />
    </>
  );
}
