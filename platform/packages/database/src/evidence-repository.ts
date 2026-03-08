import { createHash, randomBytes, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type EvidenceDocumentStatus =
  | "upload_pending"
  | "uploaded"
  | "scanning"
  | "ready"
  | "rejected"
  | "superseded";

export type EvidenceDocumentRecord = Readonly<{
  id: string;
  organizationId: string;
  invoiceId: string;
  evidenceSetId: string;
  category: string;
  displayName: string;
  declaredMimeType: string;
  declaredSizeBytes: number;
  declaredSha256: Buffer;
  objectBucket: string;
  objectKey: string;
  status: EvidenceDocumentStatus;
  failureCode: string | null;
  uploadExpiresAt: Date;
}>;

export type EvidenceContextRecord = Readonly<{
  invoice: { id: string; reference: string; state: string; version: number };
  evidence: {
    id: string | null;
    version: number;
    status: string;
    files: Array<{
      id: string;
      category: string;
      displayName: string;
      size: number;
      status: string;
      uploadedAt: string | null;
      failureCode: string | null;
    }>;
  };
}>;

type DocumentRow = {
  id: string;
  organization_id: string;
  invoice_id: string;
  evidence_set_id: string;
  category: string;
  display_name: string;
  declared_mime_type: string;
  declared_size_bytes: string;
  declared_sha256: Buffer;
  object_bucket: string;
  object_key: string;
  status: EvidenceDocumentStatus;
  failure_code: string | null;
  upload_expires_at: Date;
};

const mapDocument = (row: DocumentRow): EvidenceDocumentRecord => ({
  id: row.id,
  organizationId: row.organization_id,
  invoiceId: row.invoice_id,
  evidenceSetId: row.evidence_set_id,
  category: row.category,
  displayName: row.display_name,
  declaredMimeType: row.declared_mime_type,
  declaredSizeBytes: Number(row.declared_size_bytes),
  declaredSha256: row.declared_sha256,
  objectBucket: row.object_bucket,
  objectKey: row.object_key,
  status: row.status,
  failureCode: row.failure_code,
  uploadExpiresAt: row.upload_expires_at,
});

export class EvidenceRepository {
  public constructor(private readonly pool: Pool) {}

  public async context(organizationId: string, invoiceId: string): Promise<EvidenceContextRecord | null> {
    const invoice = await this.pool.query<{ id: string; invoice_number: string; state: string; version: number }>(
      "SELECT id,invoice_number,state,version FROM invoice.invoices WHERE organization_id=$1 AND id=$2",
      [organizationId, invoiceId],
    );
    if (!invoice.rowCount) return null;
    const evidenceSet = await this.pool.query<{ id: string; version: number; status: string }>(
      "SELECT id,version,status FROM evidence.evidence_sets WHERE organization_id=$1 AND invoice_id=$2 AND status NOT IN('superseded','frozen') ORDER BY version DESC LIMIT 1",
      [organizationId, invoiceId],
    );
    const set = evidenceSet.rows[0];
    const files = set
      ? await this.pool.query<{
          id: string;
          category: string;
          display_name: string;
          declared_size_bytes: string;
          status: string;
          uploaded_at: Date | null;
          failure_code: string | null;
        }>(
          "SELECT id,category,display_name,declared_size_bytes,status,uploaded_at,failure_code FROM evidence.documents WHERE organization_id=$1 AND invoice_id=$2 AND evidence_set_id=$3 ORDER BY created_at,id",
          [organizationId, invoiceId, set.id],
        )
      : { rows: [] };
    const row = invoice.rows[0]!;
    return {
      invoice: { id: invoiceId, reference: row.invoice_number, state: row.state, version: row.version },
      evidence: {
        id: set?.id ?? null,
        version: set?.version ?? 1,
        status: set?.status ?? "draft",
        files: files.rows.map((file) => ({
          id: file.id,
          category: file.category,
          displayName: file.display_name,
          size: Number(file.declared_size_bytes),
          status: file.status,
          uploadedAt: file.uploaded_at?.toISOString() ?? null,
          failureCode: file.failure_code,
        })),
      },
    };
  }

  public async createPending(input: {
    organizationId: string;
    invoiceId: string;
    actorUserId: string;
    expectedInvoiceVersion: number;
    category: string;
    displayName: string;
    declaredMimeType: string;
    declaredSizeBytes: number;
    sha256Hex: string;
    bucket: string;
    expiresAt: Date;
    correlationId: string;
    idempotencyKey: string;
    requestHash: Buffer;
  }): Promise<{ document: EvidenceDocumentRecord; replayed: boolean }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const replay = await client.query<DocumentRow & { request_hash: Buffer }>(
        "SELECT * FROM evidence.documents WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",
        [input.organizationId, input.idempotencyKey],
      );
      if (replay.rows[0]) {
        if (!replay.rows[0].request_hash.equals(input.requestHash)) throw new Error("IDEMPOTENCY_KEY_REUSE");
        await client.query("COMMIT");
        return { document: mapDocument(replay.rows[0]), replayed: true };
      }
      const invoice = await client.query<{ version: number; state: string }>(
        "SELECT version,state FROM invoice.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE",
        [input.organizationId, input.invoiceId],
      );
      const current = invoice.rows[0];
      if (!current) throw new Error("INVOICE_NOT_FOUND");
      if (current.version !== input.expectedInvoiceVersion || current.state !== "draft") {
        throw new Error("EVIDENCE_VERSION_CONFLICT");
      }
      const set = await this.ensureEvidenceSet(client, input.organizationId, input.invoiceId);
      const id = randomUUID();
      const key = `quarantine/${input.organizationId}/${input.invoiceId}/${set.version}/${randomUUID()}`;
      const result = await client.query<DocumentRow>(
        `INSERT INTO evidence.documents(
          id,evidence_set_id,organization_id,invoice_id,category,display_name,declared_mime_type,
          declared_size_bytes,declared_sha256,object_bucket,object_key,idempotency_key,request_hash,status,upload_expires_at
        ) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,'upload_pending',$14) RETURNING *`,
        [
          id,
          set.id,
          input.organizationId,
          input.invoiceId,
          input.category,
          input.displayName,
          input.declaredMimeType,
          input.declaredSizeBytes,
          Buffer.from(input.sha256Hex, "hex"),
          input.bucket,
          key,
          input.idempotencyKey,
          input.requestHash,
          input.expiresAt,
        ],
      );
      await client.query(
        "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail) VALUES($1,$2,$3,'evidence.upload-authorized','document',$4,$5,$6)",
        [randomUUID(), input.organizationId, input.actorUserId, id, input.correlationId, { category: input.category, evidenceVersion: set.version }],
      );
      await client.query("COMMIT");
      return { document: mapDocument(result.rows[0]!), replayed: false };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  public async markUploaded(organizationId: string, invoiceId: string, documentId: string): Promise<boolean> {
    const result = await this.pool.query(
      "UPDATE evidence.documents SET status='uploaded',uploaded_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND organization_id=$2 AND invoice_id=$3 AND status='upload_pending' AND upload_expires_at>clock_timestamp()",
      [documentId, organizationId, invoiceId],
    );
    return Boolean(result.rowCount);
  }

  public async pendingForTenant(organizationId: string, invoiceId: string, documentId: string): Promise<EvidenceDocumentRecord | null> {
    const result = await this.pool.query<DocumentRow>(
      "SELECT * FROM evidence.documents WHERE id=$1 AND organization_id=$2 AND invoice_id=$3 AND status='upload_pending'",
      [documentId, organizationId, invoiceId],
    );
    return result.rows[0] ? mapDocument(result.rows[0]) : null;
  }

  public async leaseOne(): Promise<EvidenceDocumentRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "UPDATE evidence.documents SET status='rejected',failure_code='DOCUMENT_PROCESSING_FAILED',processed_at=clock_timestamp(),leased_at=NULL,updated_at=clock_timestamp() WHERE status='scanning' AND scan_attempts>=5 AND leased_at<clock_timestamp()-interval '5 minutes'",
      );
      const found = await client.query<DocumentRow>(
        "SELECT * FROM evidence.documents WHERE status='uploaded' OR (status='scanning' AND scan_attempts<5 AND leased_at<clock_timestamp()-interval '5 minutes') ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1",
      );
      const row = found.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return null;
      }
      await client.query("UPDATE evidence.documents SET status='scanning',scan_attempts=scan_attempts+1,leased_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1", [row.id]);
      await client.query("COMMIT");
      return mapDocument({ ...row, status: "scanning" });
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  public async finish(
    documentId: string,
    result: { status: "ready"; actualSize: number; hash: Buffer } | { status: "rejected"; failureCode: string },
  ): Promise<boolean> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      if (result.status === "rejected") {
        const updated = await client.query(
          "UPDATE evidence.documents SET status='rejected',failure_code=$2,processed_at=clock_timestamp(),leased_at=NULL,updated_at=clock_timestamp() WHERE id=$1 AND status='scanning' RETURNING evidence_set_id",
          [documentId, result.failureCode],
        );
        await client.query("COMMIT");
        return Boolean(updated.rowCount);
      }
      const salt = randomBytes(32);
      const commitment = createHash("sha256")
        .update("blockslips:evidence:v1")
        .update(result.hash)
        .update(salt)
        .digest();
      const updated = await client.query<{ evidence_set_id: string }>(
        "UPDATE evidence.documents SET status='ready',actual_size_bytes=$2,canonical_hash=$3,commitment=$4,commitment_salt=$5,processed_at=clock_timestamp(),leased_at=NULL,updated_at=clock_timestamp() WHERE id=$1 AND status='scanning' RETURNING evidence_set_id",
        [documentId, result.actualSize, result.hash, commitment, salt],
      );
      const evidenceSetId = updated.rows[0]?.evidence_set_id;
      if (evidenceSetId) {
        await client.query(
          "UPDATE evidence.evidence_sets sets SET status=CASE WHEN EXISTS(SELECT 1 FROM evidence.documents d WHERE d.evidence_set_id=sets.id AND d.category='invoice_pdf' AND d.status='ready') THEN 'ready' ELSE 'processing' END,updated_at=clock_timestamp() WHERE id=$1",
          [evidenceSetId],
        );
        const setState = await client.query<{ status: string; invoice_id: string }>(
          "SELECT status,invoice_id FROM evidence.evidence_sets WHERE id=$1",
          [evidenceSetId],
        );
        if (setState.rows[0]?.status === "ready") {
          const invoice = await client.query<{ id: string; organization_id: string; version: number }>(
            "UPDATE invoice.invoices SET state='ready_to_submit',selected_evidence_set_id=$2,version=version+1,updated_at=clock_timestamp() WHERE id=$1 AND state IN ('draft','evidence_processing') RETURNING id,organization_id,version",
            [setState.rows[0].invoice_id, evidenceSetId],
          );
          const transitioned = invoice.rows[0];
          if (transitioned) {
            const occurredAt = new Date();
            await client.query(
              "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,actor_type,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,NULL,'system','invoices.invoice-evidence.ready','invoice',$3,$4,$5,$6)",
              [randomUUID(), transitioned.organization_id, transitioned.id, `evidence:${documentId}`, { state: "ready_to_submit", version: transitioned.version, evidenceSetId }, occurredAt],
            );
            await client.query(
              "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'invoice',$2,'invoices.invoice-evidence.ready.v1',$3,$4)",
              [randomUUID(), transitioned.id, { invoiceId: transitioned.id, organizationId: transitioned.organization_id, evidenceSetId, version: transitioned.version }, occurredAt],
            );
          }
        }
      }
      await client.query("COMMIT");
      return Boolean(evidenceSetId);
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async ensureEvidenceSet(
    client: PoolClient,
    organizationId: string,
    invoiceId: string,
  ): Promise<{ id: string; version: number; status: string }> {
    await client.query(
      "INSERT INTO evidence.evidence_sets(id,organization_id,invoice_id,version,status) VALUES($1,$2,$3,1,'draft') ON CONFLICT DO NOTHING",
      [randomUUID(), organizationId, invoiceId],
    );
    const result = await client.query<{ id: string; version: number; status: string }>(
      "SELECT id,version,status FROM evidence.evidence_sets WHERE organization_id=$1 AND invoice_id=$2 AND status NOT IN('superseded','frozen') ORDER BY version DESC LIMIT 1 FOR UPDATE",
      [organizationId, invoiceId],
    );
    if (!result.rows[0]) throw new Error("EVIDENCE_SET_CREATE_FAILED");
    return result.rows[0];
  }
}
