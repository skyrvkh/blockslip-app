import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type CreateInvoiceContextRecord = Readonly<{
  organization: { id: string; displayName: string; eligibility: "eligible" };
  buyers: Array<{ id: string; displayLabel: string; enabled: boolean }>;
  assets: Array<{ assetContract: string; code: string; decimals: number; minimumBaseUnits: string; maximumBaseUnits: string }>;
}>;

export type CreateDraftInput = Readonly<{
  organizationId: string;
  actorUserId: string;
  buyerId: string;
  invoiceReference: string;
  issueDate: string;
  dueDate: string;
  assetContract: string;
  amountBaseUnits: string;
  purchaseOrderReference?: string | null;
  description?: string | null;
  idempotencyKey: string;
  correlationId: string;
  requestHash: Buffer;
}>;

export type CreatedDraft = Readonly<{
  outcome: "created";
  replayed: boolean;
  invoice: { id: string; state: "draft"; version: 1; displayReference: string; route: string; evidenceRoute: string; createdAt: string };
  auditEventId: string;
}>;

export class PersistenceConflictError extends Error {
  public constructor(public readonly code: "IDEMPOTENCY_KEY_REUSE" | "INVOICE_REFERENCE_CONFLICT" | "IDEMPOTENCY_IN_PROGRESS") { super(code); }
}
export class OriginationPolicyError extends Error {
  public constructor(public readonly code: "BUYER_OR_ASSET_NOT_ELIGIBLE" | "AMOUNT_OUTSIDE_POLICY") { super(code); }
}

export class OriginationRepository {
  public constructor(private readonly pool: Pool) {}

  public async context(organizationId: string): Promise<CreateInvoiceContextRecord | null> {
    const [organization, buyers, assets] = await Promise.all([
      this.pool.query<{ id: string; display_name: string }>("SELECT id, display_name FROM platform.organizations WHERE id=$1 AND status='active'", [organizationId]),
      this.pool.query<{ id: string; display_label: string; eligible: boolean }>("SELECT id, display_label, eligible FROM platform.buyers WHERE organization_id=$1 ORDER BY display_label,id", [organizationId]),
      this.pool.query<{ asset_contract: string; code: string; decimals: number; minimum_base_units: string; maximum_base_units: string }>("SELECT asset_contract,code,decimals,minimum_base_units,maximum_base_units FROM platform.asset_policies WHERE enabled=true ORDER BY code,asset_contract"),
    ]);
    if (!organization.rowCount) return null;
    return {
      organization: { id: organizationId, displayName: organization.rows[0]!.display_name, eligibility: "eligible" },
      buyers: buyers.rows.map((row) => ({ id: row.id, displayLabel: row.display_label, enabled: row.eligible })),
      assets: assets.rows.map((row) => ({ assetContract: row.asset_contract, code: row.code, decimals: row.decimals, minimumBaseUnits: row.minimum_base_units, maximumBaseUnits: row.maximum_base_units })),
    };
  }

  public async createDraft(input: CreateDraftInput): Promise<CreatedDraft> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const replay = await this.reserveIdempotency(client, input);
      if (replay) { await client.query("COMMIT"); return replay; }
      const context = await this.contextWithClient(client, input.organizationId, input.buyerId, input.assetContract, input.amountBaseUnits);
      const normalized = input.invoiceReference.trim().toUpperCase();
      const fingerprint = createHash("sha256").update(`v1:${input.organizationId}:${input.buyerId}:${normalized}`).digest();
      const invoiceId = randomUUID();
      const auditEventId = randomUUID();
      const outboxId = randomUUID();
      const createdAt = new Date();
      try {
        await client.query(`INSERT INTO invoice.invoices(id,organization_id,seller_user_id,buyer_id,invoice_number,normalized_reference,
          buyer_hash,document_hash,metadata_hash,asset_code,asset_contract,asset_decimals,invoice_amount,issue_date,due_at,
          purchase_order_reference,description,state,created_at,updated_at)
          VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,'draft',$18,$18)`, [
          invoiceId,input.organizationId,input.actorUserId,input.buyerId,input.invoiceReference.trim(),normalized,
          createHash("sha256").update(input.buyerId).digest(),null,null,context.code,input.assetContract,
          context.decimals,input.amountBaseUnits,input.issueDate,input.dueDate,input.purchaseOrderReference ?? null,input.description ?? null,createdAt,
        ]);
        await client.query("INSERT INTO invoice.invoice_fingerprints(invoice_id,organization_id,buyer_id,normalized_reference,policy_version,fingerprint) VALUES($1,$2,$3,$4,'v1',$5)", [invoiceId,input.organizationId,input.buyerId,normalized,fingerprint]);
      } catch (error: unknown) {
        if ((error as { code?: string }).code === "23505") throw new PersistenceConflictError("INVOICE_REFERENCE_CONFLICT");
        throw error;
      }
      await client.query("INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,'invoices.invoice-draft.created','invoice',$4,$5,$6,$7)", [auditEventId,input.organizationId,input.actorUserId,invoiceId,input.correlationId,{ state: "draft", version: 1 },createdAt]);
      await client.query("INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'invoice',$2,'invoices.invoice-draft.created.v1',$3,$4)", [outboxId,invoiceId,{ invoiceId, organizationId: input.organizationId, version: 1 },createdAt]);
      const result: CreatedDraft = { outcome: "created", replayed: false, invoice: { id: invoiceId,state:"draft",version:1,displayReference:input.invoiceReference.trim(),route:`/app/organizations/${input.organizationId}/seller/invoices/${invoiceId}`,evidenceRoute:`/app/organizations/${input.organizationId}/seller/invoices/${invoiceId}/evidence`,createdAt:createdAt.toISOString() }, auditEventId };
      await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2", [input.organizationId,input.idempotencyKey,result]);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  private async reserveIdempotency(client: PoolClient, input: CreateDraftInput): Promise<CreatedDraft | null> {
    const inserted = await client.query("INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key", [input.organizationId,input.idempotencyKey,input.requestHash]);
    if (inserted.rowCount) return null;
    const existing = await client.query<{ request_hash: Buffer; status: string; response_body: CreatedDraft }>("SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE", [input.organizationId,input.idempotencyKey]);
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(input.requestHash)) throw new PersistenceConflictError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body) throw new PersistenceConflictError("IDEMPOTENCY_IN_PROGRESS");
    return { ...row.response_body, replayed: true };
  }

  private async contextWithClient(client: PoolClient, organizationId: string, buyerId: string, assetContract: string, amountBaseUnits: string): Promise<{ code: string; decimals: number; minimum_base_units: string; maximum_base_units: string }> {
    const result = await client.query<{ code: string; decimals: number; minimum_base_units: string; maximum_base_units: string }>(`SELECT assets.code,assets.decimals,assets.minimum_base_units,assets.maximum_base_units FROM platform.buyers buyers CROSS JOIN platform.asset_policies assets
      WHERE buyers.organization_id=$1 AND buyers.id=$2 AND buyers.eligible=true AND assets.asset_contract=$3 AND assets.enabled=true`, [organizationId,buyerId,assetContract]);
    if (!result.rowCount) throw new OriginationPolicyError("BUYER_OR_ASSET_NOT_ELIGIBLE");
    const policy = result.rows[0]!;
    const amount = BigInt(amountBaseUnits);
    if (amount < BigInt(policy.minimum_base_units) || amount > BigInt(policy.maximum_base_units)) throw new OriginationPolicyError("AMOUNT_OUTSIDE_POLICY");
    return policy;
  }
}
