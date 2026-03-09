import Link from "next/link";
import { apiGet } from "@/lib/api";
import type { ComplianceWorkspace } from "@/lib/types";

export const dynamic = "force-dynamic";
export const metadata = { title: "Compliance workspace" };
export default async function ComplianceWorkspacePage({ params }: { params: Promise<{ organizationId: string }> }) {
  const { organizationId } = await params;
  const model = await apiGet<ComplianceWorkspace>(`/v1/organizations/${organizationId}/compliance/counterparties`, organizationId);
  return <>
    <div className="page-header"><div><p className="eyebrow">Compliance and counterparty operations</p><h1>Counterparties and cases</h1><p className="muted">Review fictional KYB profiles, deterministic screening outcomes, qualifications, and attributable case decisions.</p></div><span className="network">Sandbox provider only</span></div>
    <section className="summary-grid" aria-label="Compliance summary"><Summary label="Counterparties" value={model.summary.counterparties}/><Summary label="Approved" value={model.summary.approved}/><Summary label="Open cases" value={model.summary.openCases}/><Summary label="Reviews due" value={model.summary.reviewsDue}/></section>
    <div className="table-wrap"><table><caption className="sr-only">Compliance counterparties</caption><thead><tr><th>Counterparty</th><th>Jurisdiction</th><th>Profile state</th><th>Risk tier</th><th>Latest screening</th><th>Case</th><th>Next review</th></tr></thead><tbody>{model.items.map((item)=><tr key={item.organizationId}><td><Link href={item.route}>{item.displayLabel}</Link></td><td>{item.jurisdiction}</td><td><span className={`state ${item.state==="approved"?"success":item.state==="suspended"?"danger":"warning"}`}>{item.state.replaceAll("_"," ")}</span></td><td>{item.riskTier??"Unassigned"}</td><td>{item.latestScreening?item.latestScreening.result:"Not screened"}</td><td>{item.activeCase?<span className="state warning">{item.activeCase.state.replaceAll("_"," ")}</span>:"—"}</td><td>{item.nextReviewAt?new Date(item.nextReviewAt).toLocaleDateString():"Not scheduled"}</td></tr>)}</tbody></table></div>
    <div className="mobile-list">{model.items.map((item)=><article className="card" key={item.organizationId}><div className="page-header"><Link href={item.route}><strong>{item.displayLabel}</strong></Link><span className={`state ${item.state==="approved"?"success":"warning"}`}>{item.state.replaceAll("_"," ")}</span></div><p>{item.jurisdiction} · Risk {item.riskTier??"unassigned"}</p>{item.activeCase&&<p className="muted">Active case: {item.activeCase.state.replaceAll("_"," ")}</p>}</article>)}</div>
    <p className="disclosure">Fictional records · Deterministic mock provider · No real compliance clearance · Observed {new Date(model.observedAt).toLocaleString()}</p>
  </>;
}
function Summary({label,value}:{label:string;value:number}){return <article className="summary-card"><span className="muted">{label}</span><strong className="summary-value">{value}</strong></article>}
