import { apiGetWithHeaders } from "@/lib/api";
import type { SubmissionContext } from "@/lib/types";
import { SubmissionReview } from "./submission-review";

export const dynamic = "force-dynamic";
export const metadata = { title: "Review and submit invoice" };

export default async function ReviewInvoicePage({ params }: { params: Promise<{ organizationId:string;invoiceId:string }> }) {
  const { organizationId,invoiceId }=await params;
  const {data,etag}=await apiGetWithHeaders<SubmissionContext>(`/v1/organizations/${organizationId}/invoices/${invoiceId}/submission-context`,organizationId);
  if(!etag) throw new Error("SUBMISSION_ETAG_MISSING");
  return <><div className="page-header"><div><p className="eyebrow">Invoices / {data.invoice.displayReference} / Review and submit</p><h1>Review and submit invoice</h1><p className="muted">Confirm the immutable fictional invoice snapshot before sending it to off-chain verification.</p></div><span className="state success">Ready to submit</span></div><SubmissionReview organizationId={organizationId} context={data} etag={etag}/></>;
}
