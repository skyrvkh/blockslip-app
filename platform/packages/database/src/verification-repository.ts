import { randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type VerificationQueueItem = Readonly<{
  reviewId: string;
  invoiceId: string;
  sellerDisplayLabel: string;
  invoiceReference: string;
  amountBaseUnits: string;
  assetCode: string;
  assetDecimals: number;
  dueDate: string;
  state: string;
  version: number;
  submittedAt: string;
  assignment: "unassigned" | "assigned_to_me";
  route: string;
}>;
export type VerificationReviewContext = Readonly<{
  review: {
    id: string;
    state: string;
    version: number;
    submittedAt: string;
    assignment: "unassigned" | "assigned_to_me";
  };
  invoice: {
    id: string;
    displayReference: string;
    state: string;
    version: number;
    sellerDisplayLabel: string;
    buyerDisplayLabel: string;
    amount: {
      baseUnits: string;
      decimals: number;
      display: string;
      assetCode: string;
    };
    issueDate: string;
    dueDate: string;
    executionMode: "deterministic_legacy" | "soroban";
  };
  evidence: {
    versionId: string;
    version: number;
    status: string;
    documents: Array<{
      id: string;
      category: string;
      displayName: string;
      sizeBytes: number;
      scanStatus: string;
    }>;
  };
}>;
export type VerificationCommandResult = Readonly<{
  replayed: boolean;
  review: { id: string; state: string; version: number; route: string };
  invoice: { id: string; state: string; version: number };
  auditEventId: string;
}>;
export type VerificationErrorCode =
  | "REVIEW_NOT_FOUND"
  | "VERSION_CONFLICT"
  | "REVIEW_STATE_CONFLICT"
  | "ASSIGNMENT_CONFLICT"
  | "INVOICE_STATE_CONFLICT"
  | "CHAIN_EXECUTION_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSE"
  | "IDEMPOTENCY_IN_PROGRESS";
export class VerificationError extends Error {
  public constructor(public readonly code: VerificationErrorCode) {
    super(code);
  }
}

type ReviewRow = {
  review_id: string;
  invoice_id: string;
  seller_organization_id: string;
  review_state: string;
  review_version: number;
  submitted_at: Date;
  assigned_verifier_user_id: string | null;
  assigned_verifier_organization_id: string | null;
  invoice_number: string;
  invoice_state: string;
  invoice_version: number;
  invoice_amount: string;
  asset_code: string;
  asset_decimals: number;
  issue_date: string;
  due_date: string;
  seller_label: string;
  buyer_label: string;
  evidence_set_id: string;
  evidence_version: number;
  evidence_status: string;
  execution_mode: "deterministic_legacy" | "soroban";
};

export class VerificationRepository {
  public constructor(private readonly pool: Pool) {}

  public async queue(
    verifierOrganizationId: string,
    actorUserId: string,
  ): Promise<{
    items: VerificationQueueItem[];
    summary: {
      unassigned: number;
      assignedToMe: number;
      oldestSubmittedAt: string | null;
    };
    observedAt: string;
  }> {
    const result = await this.pool.query<ReviewRow>(
      `${this.baseSelect()} WHERE r.seller_organization_id<>$1 AND ((r.state='pending' AND r.assigned_verifier_user_id IS NULL) OR (r.assigned_verifier_organization_id=$1 AND r.assigned_verifier_user_id=$2 AND r.state IN('in_review','information_requested'))) ORDER BY CASE WHEN r.assigned_verifier_user_id=$2 THEN 0 ELSE 1 END,r.submitted_at,r.id LIMIT 100`,
      [verifierOrganizationId, actorUserId],
    );
    const items = result.rows.map((row) =>
      this.queueItem(row, verifierOrganizationId, actorUserId),
    );
    return {
      items,
      summary: {
        unassigned: items.filter((item) => item.assignment === "unassigned")
          .length,
        assignedToMe: items.filter(
          (item) => item.assignment === "assigned_to_me",
        ).length,
        oldestSubmittedAt: items[0]?.submittedAt ?? null,
      },
      observedAt: new Date().toISOString(),
    };
  }

  public async context(
    verifierOrganizationId: string,
    actorUserId: string,
    reviewId: string,
  ): Promise<VerificationReviewContext | null> {
    const result = await this.pool.query<ReviewRow>(
      `${this.baseSelect()} WHERE r.id=$3 AND r.seller_organization_id<>$1 AND ((r.state='pending' AND r.assigned_verifier_user_id IS NULL) OR (r.assigned_verifier_organization_id=$1 AND r.assigned_verifier_user_id=$2))`,
      [verifierOrganizationId, actorUserId, reviewId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const documents = await this.pool.query<{
      id: string;
      category: string;
      display_name: string;
      actual_size_bytes: string | null;
      declared_size_bytes: string;
      status: string;
    }>(
      "SELECT id,category,display_name,actual_size_bytes,declared_size_bytes,status FROM evidence.documents WHERE evidence_set_id=$1 ORDER BY created_at,id",
      [row.evidence_set_id],
    );
    return {
      review: {
        id: row.review_id,
        state: row.review_state,
        version: row.review_version,
        submittedAt: row.submitted_at.toISOString(),
        assignment:
          row.assigned_verifier_user_id === actorUserId
            ? "assigned_to_me"
            : "unassigned",
      },
      invoice: {
        id: row.invoice_id,
        displayReference: row.invoice_number,
        state: row.invoice_state,
        version: row.invoice_version,
        sellerDisplayLabel: row.seller_label,
        buyerDisplayLabel: row.buyer_label,
        amount: {
          baseUnits: row.invoice_amount,
          decimals: row.asset_decimals,
          display: this.format(row.invoice_amount, row.asset_decimals),
          assetCode: row.asset_code,
        },
        issueDate: row.issue_date,
        dueDate: row.due_date,
        executionMode: row.execution_mode,
      },
      evidence: {
        versionId: row.evidence_set_id,
        version: row.evidence_version,
        status: row.evidence_status,
        documents: documents.rows.map((document) => ({
          id: document.id,
          category: document.category,
          displayName: document.display_name,
          sizeBytes: Number(
            document.actual_size_bytes ?? document.declared_size_bytes,
          ),
          scanStatus: document.status,
        })),
      },
    };
  }

  public async claim(input: {
    verifierOrganizationId: string;
    actorUserId: string;
    reviewId: string;
    expectedVersion: number;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<VerificationCommandResult> {
    return this.mutate(input, "claim", async (client, row, now) => {
      if (row.review_state !== "pending")
        throw new VerificationError("REVIEW_STATE_CONFLICT");
      if (
        row.assigned_verifier_user_id &&
        row.assigned_verifier_user_id !== input.actorUserId
      )
        throw new VerificationError("ASSIGNMENT_CONFLICT");
      const updated = await client.query<{ version: number }>(
        "UPDATE verification.reviews SET state='in_review',assigned_verifier_organization_id=$2,assigned_verifier_user_id=$3,version=version+1,updated_at=$4 WHERE id=$1 RETURNING version",
        [input.reviewId, input.verifierOrganizationId, input.actorUserId, now],
      );
      return {
        reviewState: "in_review",
        reviewVersion: updated.rows[0]!.version,
        invoiceState: row.invoice_state,
        invoiceVersion: row.invoice_version,
        eventType: "verification.review.claimed.v1",
      };
    });
  }

  public async decide(input: {
    verifierOrganizationId: string;
    actorUserId: string;
    reviewId: string;
    expectedVersion: number;
    decision: "approve" | "reject";
    reasonCode: string;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<VerificationCommandResult> {
    return this.mutate(input, "decision", async (client, row, now) => {
      if (row.review_state !== "in_review")
        throw new VerificationError("REVIEW_STATE_CONFLICT");
      if (
        row.assigned_verifier_organization_id !==
          input.verifierOrganizationId ||
        row.assigned_verifier_user_id !== input.actorUserId
      )
        throw new VerificationError("ASSIGNMENT_CONFLICT");
      if (row.invoice_state !== "submitted")
        throw new VerificationError("INVOICE_STATE_CONFLICT");
      if (row.execution_mode === "soroban")
        throw new VerificationError("CHAIN_EXECUTION_REQUIRED");
      const reviewState =
        input.decision === "approve" ? "approved" : "rejected";
      const invoiceState =
        input.decision === "approve" ? "verified" : "rejected";
      const review = await client.query<{ version: number }>(
        "UPDATE verification.reviews SET state=$2,decision_reason_code=$3,decided_at=$4,version=version+1,updated_at=$4 WHERE id=$1 RETURNING version",
        [input.reviewId, reviewState, input.reasonCode, now],
      );
      const invoice = await client.query<{ version: number }>(
        "UPDATE invoice.invoices SET state=$2,version=version+1,updated_at=$3 WHERE id=$1 RETURNING version",
        [row.invoice_id, invoiceState, now],
      );
      return {
        reviewState,
        reviewVersion: review.rows[0]!.version,
        invoiceState,
        invoiceVersion: invoice.rows[0]!.version,
        eventType:
          input.decision === "approve"
            ? "verification.invoice.approved.v1"
            : "verification.invoice.rejected.v1",
      };
    });
  }

  private async mutate(
    input: {
      verifierOrganizationId: string;
      actorUserId: string;
      reviewId: string;
      expectedVersion: number;
      idempotencyKey: string;
      requestHash: Buffer;
      correlationId: string;
    },
    operation: string,
    change: (
      client: PoolClient,
      row: ReviewRow,
      now: Date,
    ) => Promise<{
      reviewState: string;
      reviewVersion: number;
      invoiceState: string;
      invoiceVersion: number;
      eventType: string;
    }>,
  ): Promise<VerificationCommandResult> {
    const client = await this.pool.connect();
    const key = `verification:${operation}:${input.actorUserId}:${input.reviewId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.verifierOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const locked = await client.query<ReviewRow>(
        `${this.baseSelect()} WHERE r.id=$2 AND r.seller_organization_id<>$1 FOR UPDATE OF r,i`,
        [input.verifierOrganizationId, input.reviewId],
      );
      const row = locked.rows[0];
      if (!row) throw new VerificationError("REVIEW_NOT_FOUND");
      if (row.review_version !== input.expectedVersion)
        throw new VerificationError("VERSION_CONFLICT");
      const now = new Date();
      const changed = await change(client, row, now);
      const auditEventId = randomUUID();
      await client.query(
        "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'verification_review',$5,$6,$7,$8)",
        [
          auditEventId,
          input.verifierOrganizationId,
          input.actorUserId,
          `verification.review.${operation}ed`,
          input.reviewId,
          input.correlationId,
          { state: changed.reviewState, version: changed.reviewVersion },
          now,
        ],
      );
      await client.query(
        "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'verification_review',$2,$3,$4,$5)",
        [
          randomUUID(),
          input.reviewId,
          changed.eventType,
          {
            reviewId: input.reviewId,
            invoiceId: row.invoice_id,
            sellerOrganizationId: row.seller_organization_id,
            state: changed.reviewState,
            version: changed.reviewVersion,
          },
          now,
        ],
      );
      const result: VerificationCommandResult = {
        replayed: false,
        review: {
          id: input.reviewId,
          state: changed.reviewState,
          version: changed.reviewVersion,
          route: `/app/organizations/${input.verifierOrganizationId}/verifier/reviews/${input.reviewId}`,
        },
        invoice: {
          id: row.invoice_id,
          state: changed.invoiceState,
          version: changed.invoiceVersion,
        },
        auditEventId,
      };
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=200,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.verifierOrganizationId, key, result],
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async reserve(
    client: PoolClient,
    organizationId: string,
    key: string,
    hash: Buffer,
  ): Promise<VerificationCommandResult | null> {
    const inserted = await client.query(
      "INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key",
      [organizationId, key, hash],
    );
    if (inserted.rowCount) return null;
    const existing = await client.query<{
      request_hash: Buffer;
      status: string;
      response_body: VerificationCommandResult;
    }>(
      "SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",
      [organizationId, key],
    );
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(hash))
      throw new VerificationError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body)
      throw new VerificationError("IDEMPOTENCY_IN_PROGRESS");
    return { ...row.response_body, replayed: true };
  }
  private baseSelect(): string {
    return `SELECT r.id review_id,r.invoice_id,r.seller_organization_id,r.state review_state,r.version review_version,r.submitted_at,r.assigned_verifier_user_id,r.assigned_verifier_organization_id,i.invoice_number,i.state invoice_state,i.version invoice_version,i.invoice_amount::text,i.asset_code,i.asset_decimals,i.issue_date::text,i.due_at::date::text due_date,i.execution_mode,seller.display_name seller_label,buyer.display_label buyer_label,r.evidence_set_id,es.version evidence_version,es.status evidence_status FROM verification.reviews r JOIN invoice.invoices i ON i.id=r.invoice_id JOIN platform.organizations seller ON seller.id=r.seller_organization_id JOIN platform.buyers buyer ON buyer.organization_id=i.organization_id AND buyer.id=i.buyer_id JOIN evidence.evidence_sets es ON es.id=r.evidence_set_id JOIN compliance.qualifications qualification ON qualification.subject_organization_id=$1 AND qualification.qualification='verifier' AND qualification.state='active' AND qualification.effective_at<=clock_timestamp() AND qualification.expires_at>clock_timestamp()`;
  }
  private queueItem(
    row: ReviewRow,
    organizationId: string,
    userId: string,
  ): VerificationQueueItem {
    return {
      reviewId: row.review_id,
      invoiceId: row.invoice_id,
      sellerDisplayLabel: row.seller_label,
      invoiceReference: row.invoice_number,
      amountBaseUnits: row.invoice_amount,
      assetCode: row.asset_code,
      assetDecimals: row.asset_decimals,
      dueDate: row.due_date,
      state: row.review_state,
      version: row.review_version,
      submittedAt: row.submitted_at.toISOString(),
      assignment:
        row.assigned_verifier_organization_id === organizationId &&
        row.assigned_verifier_user_id === userId
          ? "assigned_to_me"
          : "unassigned",
      route: `/app/organizations/${organizationId}/verifier/reviews/${row.review_id}`,
    };
  }
  private format(baseUnits: string, decimals: number): string {
    const padded = baseUnits.padStart(decimals + 1, "0");
    return `${padded.slice(0, -decimals) || "0"}${decimals ? `.${padded.slice(-decimals)}` : ""}`;
  }
}
