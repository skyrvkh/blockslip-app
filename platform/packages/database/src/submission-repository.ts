import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export const sandboxSellerAttestation = Object.freeze({
  version: "seller-attestation-sandbox-v1",
  text: "For this fictional Testnet simulation, I confirm that the invoice data is accurate and has not been submitted elsewhere in Blockslips.",
});
export const sandboxSellerAttestationCommitment = createHash("sha256").update(sandboxSellerAttestation.text).digest("hex");

export type SubmissionContextRecord = Readonly<{
  invoice: {
    id: string;
    displayReference: string;
    state: string;
    version: number;
    issueDate: string;
    dueDate: string;
    amount: { baseUnits: string; decimals: number; display: string; assetCode: string; assetContract: string };
    selectedEvidenceVersionId: string | null;
    updatedAt: string;
  };
  buyer: { id: string; displayLabel: string; confirmationRequired: boolean };
  evidence: {
    versionId: string | null;
    version: number;
    status: string;
    commitment: string | null;
    documents: Array<{ id: string; category: string; displayName: string; sizeBytes: number; scanStatus: string; uploadedAt: string | null; previewAvailable: boolean }>;
  };
  eligibility: { policyVersion: string; checks: Array<{ code: string; label: string; status: "pass" | "block"; recoveryRoute: string | null }> };
  blockers: Array<{ code: string; message: string; recoveryRoute: string | null }>;
  etag: string;
}>;

export type SubmitInvoiceResult = Readonly<{
  outcome: "submitted" | "duplicate_review_required";
  replayed: boolean;
  invoice: { id: string; state: "submitted" | "duplicate_review_required"; version: number; submittedAt: string; route: string };
  verificationReview: { id: string; state: "pending" } | null;
  duplicateReview: { id: string; state: "pending" } | null;
  operation: { id: string; state: "accepted"; route: string };
  auditEventId: string;
}>;

export type SubmissionErrorCode =
  | "INVOICE_NOT_FOUND"
  | "INVOICE_VERSION_CONFLICT"
  | "INVOICE_STATE_CONFLICT"
  | "EVIDENCE_VERSION_CONFLICT"
  | "SUBMISSION_BLOCKED"
  | "ATTESTATION_REQUIRED"
  | "CHAIN_EXECUTION_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSE"
  | "IDEMPOTENCY_IN_PROGRESS";

export class SubmissionError extends Error {
  public constructor(public readonly code: SubmissionErrorCode, public readonly blockers: readonly string[] = []) { super(code); }
}

type ContextRow = {
  id: string; invoice_number: string; state: string; version: number; issue_date: string; due_date: string;
  invoice_amount: string; asset_decimals: number; asset_code: string; asset_contract: string; updated_at: Date;
  buyer_id: string; display_label: string; evidence_set_id: string | null; evidence_version: number | null;
  evidence_status: string | null; organization_status: string; asset_enabled: boolean | null;
  minimum_base_units: string | null; maximum_base_units: string | null; policy_version: string | null; wallet_active: boolean; execution_mode: "deterministic_legacy" | "soroban";
};

export class SubmissionRepository {
  public constructor(private readonly pool: Pool) {}

  public async context(organizationId: string, invoiceId: string): Promise<SubmissionContextRecord | null> {
    const result = await this.pool.query<ContextRow>(`SELECT i.id,i.invoice_number,i.state,i.version,i.issue_date::text,
      i.due_at::date::text AS due_date,i.invoice_amount::text,i.asset_decimals,i.asset_code,i.asset_contract,i.updated_at,
      i.buyer_id,b.display_label,es.id AS evidence_set_id,es.version AS evidence_version,es.status AS evidence_status,
      o.status AS organization_status,ap.enabled AS asset_enabled,ap.minimum_base_units::text,ap.maximum_base_units::text,
      ap.policy_version,EXISTS(SELECT 1 FROM platform.wallet_bindings wb WHERE wb.organization_id=i.organization_id AND wb.network IN('local','testnet') AND wb.status='active') AS wallet_active,i.execution_mode
      FROM invoice.invoices i
      JOIN platform.organizations o ON o.id=i.organization_id
      JOIN platform.buyers b ON b.organization_id=i.organization_id AND b.id=i.buyer_id
      LEFT JOIN evidence.evidence_sets es ON es.id=i.selected_evidence_set_id
      LEFT JOIN platform.asset_policies ap ON ap.asset_contract=i.asset_contract
      WHERE i.organization_id=$1 AND i.id=$2`, [organizationId, invoiceId]);
    const row = result.rows[0];
    if (!row) return null;
    const documents = row.evidence_set_id ? await this.documents(this.pool, organizationId, invoiceId, row.evidence_set_id) : [];
    const invoicePdf = documents.find((document) => document.category === "invoice_pdf" && document.scanStatus === "ready");
    const blockers: Array<{ code: string; message: string; recoveryRoute: string | null }> = [];
    const evidenceRoute = `/app/organizations/${organizationId}/seller/invoices/${invoiceId}/evidence`;
    if (row.state !== "ready_to_submit") blockers.push({ code: "INVOICE_STATE_NOT_SUBMITTABLE", message: "The invoice is not ready to submit.", recoveryRoute: evidenceRoute });
    if (row.evidence_status !== "ready") blockers.push({ code: "EVIDENCE_NOT_READY", message: "Required evidence has not completed processing.", recoveryRoute: evidenceRoute });
    if (!invoicePdf) blockers.push({ code: "REQUIRED_DOCUMENT_MISSING", message: "A ready invoice PDF is required.", recoveryRoute: evidenceRoute });
    if (row.organization_status !== "active") blockers.push({ code: "ORGANIZATION_NOT_ELIGIBLE", message: "The fictional organization is not eligible.", recoveryRoute: null });
    if (!row.wallet_active) blockers.push({ code: "WALLET_BINDING_REQUIRED", message: "An active Testnet wallet binding is required.", recoveryRoute: `/app/organizations/${organizationId}/settings/wallets` });
    const amount = BigInt(row.invoice_amount);
    if (!row.asset_enabled) blockers.push({ code: "ASSET_NOT_ALLOWED", message: "The selected Testnet asset is not allowed.", recoveryRoute: null });
    if (!row.minimum_base_units || !row.maximum_base_units || amount < BigInt(row.minimum_base_units) || amount > BigInt(row.maximum_base_units)) blockers.push({ code: "AMOUNT_OUTSIDE_POLICY", message: "The amount is outside the active sandbox policy.", recoveryRoute: null });
    const checks = [
      { code: "BUSINESS_ELIGIBLE", label: "Fictional business profile is eligible", status: row.organization_status === "active" ? "pass" : "block", recoveryRoute: null },
      { code: "WALLET_BOUND", label: "Seller Testnet wallet is bound", status: row.wallet_active ? "pass" : "block", recoveryRoute: row.wallet_active ? null : `/app/organizations/${organizationId}/settings/wallets` },
      { code: "EVIDENCE_READY", label: "Required evidence is ready", status: row.evidence_status === "ready" && Boolean(invoicePdf) ? "pass" : "block", recoveryRoute: evidenceRoute },
    ] as Array<{ code: string; label: string; status: "pass" | "block"; recoveryRoute: string | null }>;
    return {
      invoice: {
        id: row.id, displayReference: row.invoice_number, state: row.state, version: row.version,
        issueDate: row.issue_date, dueDate: row.due_date,
        amount: { baseUnits: row.invoice_amount, decimals: row.asset_decimals, display: this.formatAmount(row.invoice_amount, row.asset_decimals), assetCode: row.asset_code, assetContract: row.asset_contract },
        selectedEvidenceVersionId: row.evidence_set_id, updatedAt: row.updated_at.toISOString(),
      },
      buyer: { id: row.buyer_id, displayLabel: row.display_label, confirmationRequired: true },
      evidence: { versionId: row.evidence_set_id, version: row.evidence_version ?? 1, status: row.evidence_status ?? "missing", commitment: invoicePdf?.commitment ?? null, documents },
      eligibility: { policyVersion: row.policy_version ?? "sandbox-eligibility-v1", checks },
      blockers,
      etag: this.etag(row.version, row.evidence_version ?? 0, row.policy_version ?? "none"),
    };
  }

  public async submit(input: {
    organizationId: string; invoiceId: string; actorUserId: string; expectedVersion: number; evidenceVersionId: string;
    legalTextVersion: string; legalTextCommitment: string; attestationAccepted: boolean; ifMatch: string;
    idempotencyKey: string; requestHash: Buffer; correlationId: string;
  }): Promise<SubmitInvoiceResult> {
    const client = await this.pool.connect();
    const scopedKey = `submission:${input.actorUserId}:${input.invoiceId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserveIdempotency(client, input.organizationId, scopedKey, input.requestHash);
      if (replay) { await client.query("COMMIT"); return replay; }
      const locked = await client.query<ContextRow>(`SELECT i.id,i.invoice_number,i.state,i.version,i.issue_date::text,
        i.due_at::date::text AS due_date,i.invoice_amount::text,i.asset_decimals,i.asset_code,i.asset_contract,i.updated_at,
        i.buyer_id,b.display_label,es.id AS evidence_set_id,es.version AS evidence_version,es.status AS evidence_status,
        o.status AS organization_status,ap.enabled AS asset_enabled,ap.minimum_base_units::text,ap.maximum_base_units::text,
        ap.policy_version,EXISTS(SELECT 1 FROM platform.wallet_bindings wb WHERE wb.organization_id=i.organization_id AND wb.network IN('local','testnet') AND wb.status='active') AS wallet_active,i.execution_mode
        FROM invoice.invoices i JOIN platform.organizations o ON o.id=i.organization_id
        JOIN platform.buyers b ON b.organization_id=i.organization_id AND b.id=i.buyer_id
        LEFT JOIN evidence.evidence_sets es ON es.id=i.selected_evidence_set_id
        LEFT JOIN platform.asset_policies ap ON ap.asset_contract=i.asset_contract
        WHERE i.organization_id=$1 AND i.id=$2 FOR UPDATE OF i`, [input.organizationId, input.invoiceId]);
      const row = locked.rows[0];
      if (!row) throw new SubmissionError("INVOICE_NOT_FOUND");
      if (row.version !== input.expectedVersion || input.ifMatch !== this.etag(row.version, row.evidence_version ?? 0, row.policy_version ?? "none")) throw new SubmissionError("INVOICE_VERSION_CONFLICT");
      if (row.execution_mode === "soroban") throw new SubmissionError("CHAIN_EXECUTION_REQUIRED");
      if (row.state !== "ready_to_submit") throw new SubmissionError("INVOICE_STATE_CONFLICT");
      if (row.evidence_set_id !== input.evidenceVersionId || row.evidence_status !== "ready") throw new SubmissionError("EVIDENCE_VERSION_CONFLICT");
      if (!input.attestationAccepted || input.legalTextVersion !== sandboxSellerAttestation.version || input.legalTextCommitment !== sandboxSellerAttestationCommitment) throw new SubmissionError("ATTESTATION_REQUIRED");
      const documents = await this.documents(client, input.organizationId, input.invoiceId, input.evidenceVersionId);
      const invoicePdf = documents.find((document) => document.category === "invoice_pdf" && document.scanStatus === "ready");
      const blockers: string[] = [];
      if (!invoicePdf) blockers.push("REQUIRED_DOCUMENT_MISSING");
      if (row.organization_status !== "active") blockers.push("ORGANIZATION_NOT_ELIGIBLE");
      if (!row.wallet_active) blockers.push("WALLET_BINDING_REQUIRED");
      if (!row.asset_enabled) blockers.push("ASSET_NOT_ALLOWED");
      const amount = BigInt(row.invoice_amount);
      if (!row.minimum_base_units || !row.maximum_base_units || amount < BigInt(row.minimum_base_units) || amount > BigInt(row.maximum_base_units)) blockers.push("AMOUNT_OUTSIDE_POLICY");
      if (blockers.length) throw new SubmissionError("SUBMISSION_BLOCKED", blockers);
      const duplicate = await client.query<{ duplicate: boolean }>(`SELECT EXISTS(
        SELECT 1 FROM evidence.documents current_document
        JOIN evidence.documents other_document ON other_document.canonical_hash=current_document.canonical_hash AND other_document.id<>current_document.id
        JOIN invoice.invoices other_invoice ON other_invoice.id=other_document.invoice_id
        WHERE current_document.evidence_set_id=$1 AND current_document.category='invoice_pdf' AND current_document.status='ready'
          AND other_document.category='invoice_pdf' AND other_document.status='ready'
          AND other_invoice.state IN ('submitted','duplicate_review_required','verified','offer_made','offer_accepted','funded','advanced','partially_repaid','repaid','past_due','defaulted','settled')
      ) AS duplicate`, [input.evidenceVersionId]);
      const outcome = duplicate.rows[0]?.duplicate ? "duplicate_review_required" : "submitted";
      const now = new Date();
      const legalAcceptanceId = randomUUID(); const auditEventId = randomUUID(); const operationId = randomUUID();
      await client.query("INSERT INTO invoice.legal_acceptances(id,organization_id,invoice_id,actor_user_id,legal_text_version,legal_text_commitment,accepted_at,correlation_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8)", [legalAcceptanceId,input.organizationId,input.invoiceId,input.actorUserId,input.legalTextVersion,Buffer.from(input.legalTextCommitment,"hex"),now,input.correlationId]);
      let verificationReview: { id: string; state: "pending" } | null = null;
      let duplicateReview: { id: string; state: "pending" } | null = null;
      if (outcome === "submitted") {
        const reviewId = randomUUID();
        await client.query("INSERT INTO verification.reviews(id,seller_organization_id,invoice_id,evidence_set_id,state,submitted_at) VALUES($1,$2,$3,$4,'pending',$5)", [reviewId,input.organizationId,input.invoiceId,input.evidenceVersionId,now]);
        verificationReview = { id: reviewId, state: "pending" };
      } else {
        const caseId = randomUUID();
        await client.query("INSERT INTO verification.duplicate_review_cases(id,seller_organization_id,invoice_id,evidence_set_id,match_type,state,created_at) VALUES($1,$2,$3,$4,'raw_document_hash','pending',$5)", [caseId,input.organizationId,input.invoiceId,input.evidenceVersionId,now]);
        duplicateReview = { id: caseId, state: "pending" };
      }
      await client.query("UPDATE evidence.evidence_sets SET status='frozen',updated_at=$2 WHERE id=$1 AND status='ready'", [input.evidenceVersionId,now]);
      const updated = await client.query<{ version: number }>("UPDATE invoice.invoices SET state=$3,version=version+1,submitted_at=$4,submitted_by_user_id=$5,legal_acceptance_id=$6,updated_at=$4 WHERE organization_id=$1 AND id=$2 RETURNING version", [input.organizationId,input.invoiceId,outcome,now,input.actorUserId,legalAcceptanceId]);
      const version = updated.rows[0]!.version;
      await client.query("INSERT INTO platform.operations(id,organization_id,operation_type,aggregate_type,aggregate_id,state,correlation_id,created_at,updated_at) VALUES($1,$2,'invoice_submission','invoice',$3,'accepted',$4,$5,$5)", [operationId,input.organizationId,input.invoiceId,input.correlationId,now]);
      await client.query("INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,'invoices.invoice.submitted','invoice',$4,$5,$6,$7)", [auditEventId,input.organizationId,input.actorUserId,input.invoiceId,input.correlationId,{outcome,evidenceVersionId:input.evidenceVersionId,legalTextVersion:input.legalTextVersion,invoiceVersion:version},now]);
      const eventType = outcome === "submitted" ? "invoices.invoice.submitted.v1" : "invoices.invoice.duplicate-review-required.v1";
      await client.query("INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'invoice',$2,$3,$4,$5)", [randomUUID(),input.invoiceId,eventType,{invoiceId:input.invoiceId,organizationId:input.organizationId,evidenceVersionId:input.evidenceVersionId,invoiceVersion:version,...(duplicateReview?{duplicateReviewCaseId:duplicateReview.id,matchType:"raw_document_hash"}:{})},now]);
      const response: SubmitInvoiceResult = { outcome,replayed:false,invoice:{id:input.invoiceId,state:outcome,version,submittedAt:now.toISOString(),route:`/app/organizations/${input.organizationId}/seller/invoices/${input.invoiceId}`},verificationReview,duplicateReview,operation:{id:operationId,state:"accepted",route:`/v1/operations/${operationId}`},auditEventId };
      await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=202,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2", [input.organizationId,scopedKey,response]);
      await client.query("COMMIT");
      return response;
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  private async reserveIdempotency(client: PoolClient, organizationId: string, key: string, requestHash: Buffer): Promise<SubmitInvoiceResult | null> {
    const inserted = await client.query("INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key", [organizationId,key,requestHash]);
    if (inserted.rowCount) return null;
    const existing = await client.query<{request_hash:Buffer;status:string;response_body:SubmitInvoiceResult}>("SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE", [organizationId,key]);
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(requestHash)) throw new SubmissionError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body) throw new SubmissionError("IDEMPOTENCY_IN_PROGRESS");
    return { ...row.response_body, replayed: true };
  }

  private async documents(client: Pick<Pool, "query"> | Pick<PoolClient, "query">, organizationId: string, invoiceId: string, evidenceSetId: string): Promise<Array<{ id:string;category:string;displayName:string;sizeBytes:number;scanStatus:string;uploadedAt:string|null;previewAvailable:boolean;commitment:string|null }>> {
    const result = await client.query<{id:string;category:string;display_name:string;actual_size_bytes:string|null;declared_size_bytes:string;status:string;uploaded_at:Date|null;commitment:Buffer|null}>("SELECT id,category,display_name,actual_size_bytes,declared_size_bytes,status,uploaded_at,commitment FROM evidence.documents WHERE organization_id=$1 AND invoice_id=$2 AND evidence_set_id=$3 ORDER BY created_at,id", [organizationId,invoiceId,evidenceSetId]);
    return result.rows.map((document)=>({id:document.id,category:document.category,displayName:document.display_name,sizeBytes:Number(document.actual_size_bytes??document.declared_size_bytes),scanStatus:document.status,uploadedAt:document.uploaded_at?.toISOString()??null,previewAvailable:document.status==="ready",commitment:document.commitment?.toString("hex")??null}));
  }

  private etag(invoiceVersion: number, evidenceVersion: number, policyVersion: string): string { return `\"invoice:${invoiceVersion}:evidence:${evidenceVersion}:policy:${policyVersion}\"`; }
  private formatAmount(baseUnits: string, decimals: number): string { const padded=baseUnits.padStart(decimals+1,"0"); const whole=padded.slice(0,-decimals)||"0"; const fraction=decimals?padded.slice(-decimals):""; return `${whole}${fraction?`.${fraction}`:""}`; }
}
