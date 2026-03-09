import { apiGet } from "@/lib/api";
import type { ComplianceDetail } from "@/lib/types";
import { ComplianceActions } from "./compliance-actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Counterparty compliance review" };
export default async function CounterpartyPage({ params }: { params: Promise<{ organizationId: string; subjectOrganizationId: string }> }) {
  const { organizationId, subjectOrganizationId } = await params;
  const context = await apiGet<ComplianceDetail>(`/v1/organizations/${organizationId}/compliance/counterparties/${subjectOrganizationId}`, organizationId);
  return <>
    <div className="page-header"><div><p className="eyebrow">Compliance / Counterparties</p><h1>{context.counterparty.displayLabel}</h1><p className="muted">Hashed fictional identity evidence, screening history, qualifications, and case outcomes.</p></div><span className={`state ${context.counterparty.state==="approved"?"success":context.counterparty.state==="suspended"?"danger":"warning"}`}>{context.counterparty.state.replaceAll("_"," ")}</span></div>
    <div className="review-grid"><div className="review-sections">
      <section className="panel"><h2>Business profile</h2><dl className="detail-grid"><div><dt>Jurisdiction</dt><dd>{context.counterparty.jurisdiction}</dd></div><div><dt>Risk tier</dt><dd>{context.counterparty.riskTier??"Unassigned"}</dd></div><div><dt>Policy</dt><dd>{context.counterparty.policyVersion}</dd></div><div><dt>Next review</dt><dd>{context.counterparty.nextReviewAt?new Date(context.counterparty.nextReviewAt).toLocaleDateString():"Not scheduled"}</dd></div></dl></section>
      <section className="panel"><h2>Beneficial ownership evidence</h2><p><strong>{context.beneficialOwnership.totalBasisPoints/100}%</strong> represented across {context.beneficialOwnership.records.length} hashed record{context.beneficialOwnership.records.length===1?"":"s"}.</p><p className="muted">Raw owner identities stored here: {context.beneficialOwnership.identityDataStored?"yes":"no"}.</p></section>
      <section className="panel"><h2>Qualifications</h2>{context.qualifications.length?<ul className="qualification-list">{context.qualifications.map(item=><li key={item.qualification}><strong>{item.qualification}</strong><span className={`state ${item.state==="active"?"success":"warning"}`}>{item.state}</span><span className="muted">Expires {new Date(item.expiresAt).toLocaleDateString()}</span></li>)}</ul>:<p className="muted">No regulated role qualification is recorded.</p>}</section>
      <section className="panel"><h2>Screening history</h2>{context.screenings.length?<ol className="repayment-history">{context.screenings.map(item=><li key={item.id}><div><strong>{item.result.replaceAll("_"," ")}</strong><span className="muted">{item.reasonCodes.join(", ")} · {new Date(item.screenedAt).toLocaleString()}</span></div><span className={`state ${item.result==="clear"?"success":"warning"}`}>{item.policyVersion}</span></li>)}</ol>:<p className="muted">No deterministic screening has been run.</p>}</section>
      <section className="panel"><h2>Case history</h2>{context.cases.length?<ol className="repayment-history">{context.cases.map(item=><li key={item.id}><div><strong>{item.reasonCode.replaceAll("_"," ")}</strong><span className="muted">{item.outcome?`Outcome: ${item.outcome.replaceAll("_"," ")}`:"Decision pending"}</span></div><span className={`state ${item.state==="resolved"?"success":"warning"}`}>{item.state}</span></li>)}</ol>:<p className="muted">No compliance case exists.</p>}</section>
    </div><ComplianceActions organizationId={organizationId} context={context}/></div>
  </>;
}
