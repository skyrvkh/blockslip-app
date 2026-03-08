import { apiGet } from "@/lib/api";
import type { EvidenceContext } from "@/lib/types";
import { EvidenceUploader } from "./evidence-uploader";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoice evidence" };

export default async function EvidencePage({
  params,
}: {
  params: Promise<{ organizationId: string; invoiceId: string }>;
}) {
  const { organizationId, invoiceId } = await params;
  const context = await apiGet<EvidenceContext>(
    `/v1/organizations/${organizationId}/invoices/${invoiceId}/evidence/context`,
    organizationId,
  );
  return (
    <>
      <div className="page-header">
        <div>
          <p className="eyebrow">Invoices / {context.invoice.reference} / Evidence</p>
          <h1>Invoice evidence</h1>
          <p className="muted">Add simulated evidence for off-chain verification. Files stay private and only commitments may reach the ledger.</p>
        </div>
        <span className={`state ${context.evidence.status === "ready" ? "success" : ""}`}>{context.evidence.status}</span>
      </div>
      <EvidenceUploader organizationId={organizationId} context={context} />
    </>
  );
}
