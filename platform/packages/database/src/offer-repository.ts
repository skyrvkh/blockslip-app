import { createHash, randomUUID } from "node:crypto";
import {
  validateFinancingTerms,
  money,
  type AssetIdentity,
} from "@blockslips/domain";
import type { Pool, PoolClient } from "pg";

export const sandboxFinancingDisclosure = Object.freeze({
  version: "sandbox-financing-disclosure-v1",
  text: "This fictional Testnet offer creates no real loan, receivable assignment, security, or investment claim.",
});
export const sandboxFinancingDisclosureCommitment = createHash("sha256")
  .update(sandboxFinancingDisclosure.text)
  .digest("hex");

export type OpportunityItem = Readonly<{
  invoiceId: string;
  sellerDisplayLabel: string;
  invoiceReference: string;
  invoiceVersion: number;
  buyerDisplayLabel: string;
  amount: {
    baseUnits: string;
    decimals: number;
    display: string;
    assetCode: string;
    assetContract: string;
  };
  dueDate: string;
  executionMode: "deterministic_legacy" | "soroban";
  tenorDays: number;
  route: string;
}>;
export type OfferView = Readonly<{
  id: string;
  funderOrganizationId: string;
  funderDisplayLabel: string;
  state: string;
  version: number;
  advanceAmount: string;
  funderRepaymentAmount: string;
  platformFeeAmount: string;
  sellerResidualAmount: string;
  expiresAt: string;
  createdAt: string;
  termsCommitment: string;
}>;
export type OfferCommandResult = Readonly<{
  replayed: boolean;
  offer: { id: string; state: string; version: number; route: string };
  invoice: { id: string; state: string; version: number };
  auditEventId: string;
}>;
export type OfferErrorCode =
  | "OPPORTUNITY_NOT_FOUND"
  | "INVOICE_NOT_FOUND"
  | "OFFER_NOT_FOUND"
  | "VERSION_CONFLICT"
  | "INVOICE_STATE_CONFLICT"
  | "CHAIN_EXECUTION_REQUIRED"
  | "OFFER_STATE_CONFLICT"
  | "OFFER_EXPIRED"
  | "TERMS_INVALID"
  | "EXPIRY_INVALID"
  | "MANDATE_BLOCKED"
  | "EXPOSURE_LIMIT_EXCEEDED"
  | "DISCLOSURE_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSE"
  | "IDEMPOTENCY_IN_PROGRESS";
export class OfferError extends Error {
  public constructor(public readonly code: OfferErrorCode) {
    super(code);
  }
}

type OpportunityRow = {
  invoice_id: string;
  invoice_number: string;
  invoice_version: number;
  seller_organization_id: string;
  seller_label: string;
  buyer_label: string;
  invoice_amount: string;
  asset_code: string;
  asset_contract: string;
  asset_decimals: number;
  issue_date: string;
  due_date: string;
  maximum_single_advance: string;
  maximum_total_exposure: string;
  maximum_tenor_days: number;
  execution_mode: "deterministic_legacy" | "soroban";
};
type OfferRow = {
  id: string;
  organization_id: string;
  invoice_id: string;
  funder_organization_id: string;
  funder_label: string;
  advance_amount: string;
  funder_repayment_amount: string;
  platform_fee_amount: string;
  seller_residual_amount: string;
  expires_at: Date;
  state: string;
  version: number;
  created_at: Date;
  terms_commitment: Buffer;
};

export class OfferRepository {
  public constructor(private readonly pool: Pool) {}
  public async opportunities(funderOrganizationId: string): Promise<{
    items: OpportunityItem[];
    summary: { eligible: number; availableExposureBaseUnits: string };
    observedAt: string;
  }> {
    const result = await this.pool.query<OpportunityRow>(
      `${this.opportunitySelect()} WHERE i.organization_id<>$1 AND i.state IN('verified','offer_made') AND (i.execution_mode='deterministic_legacy' OR i.state='verified') AND i.due_at>clock_timestamp() AND (i.due_at::date-i.issue_date)<=mandate.maximum_tenor_days AND NOT EXISTS(SELECT 1 FROM finance.financing_offers existing WHERE existing.invoice_id=i.id AND existing.funder_organization_id=$1 AND existing.state IN('active','accepted')) ORDER BY i.updated_at DESC,i.id DESC LIMIT 100`,
      [funderOrganizationId],
    );
    const exposure = await this.exposure(funderOrganizationId);
    return {
      items: result.rows.map((row) =>
        this.mapOpportunity(row, funderOrganizationId),
      ),
      summary: {
        eligible: result.rows.length,
        availableExposureBaseUnits: exposure.available,
      },
      observedAt: new Date().toISOString(),
    };
  }
  public async opportunity(
    funderOrganizationId: string,
    invoiceId: string,
  ): Promise<{
    opportunity: OpportunityItem;
    mandate: {
      maximumSingleAdvance: string;
      maximumTotalExposure: string;
      reservedExposure: string;
      availableExposure: string;
      maximumTenorDays: number;
    };
    disclosure: typeof sandboxFinancingDisclosure & { commitment: string };
  } | null> {
    const result = await this.pool.query<OpportunityRow>(
      `${this.opportunitySelect()} WHERE i.id=$2 AND i.organization_id<>$1 AND i.state IN('verified','offer_made') AND (i.execution_mode='deterministic_legacy' OR i.state='verified') AND i.due_at>clock_timestamp() AND (i.due_at::date-i.issue_date)<=mandate.maximum_tenor_days`,
      [funderOrganizationId, invoiceId],
    );
    const row = result.rows[0];
    if (!row) return null;
    const exposure = await this.exposure(
      funderOrganizationId,
      row.asset_contract,
    );
    return {
      opportunity: this.mapOpportunity(row, funderOrganizationId),
      mandate: {
        maximumSingleAdvance: row.maximum_single_advance,
        maximumTotalExposure: row.maximum_total_exposure,
        reservedExposure: exposure.reserved,
        availableExposure: exposure.available,
        maximumTenorDays: row.maximum_tenor_days,
      },
      disclosure: {
        ...sandboxFinancingDisclosure,
        commitment: sandboxFinancingDisclosureCommitment,
      },
    };
  }

  public async createOffer(input: {
    funderOrganizationId: string;
    actorUserId: string;
    invoiceId: string;
    expectedInvoiceVersion: number;
    advanceAmount: string;
    funderRepaymentAmount: string;
    platformFeeAmount: string;
    expiresAt: string;
    disclosureAccepted: boolean;
    disclosureVersion: string;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<OfferCommandResult> {
    const client = await this.pool.connect();
    const key = `offer:create:${input.actorUserId}:${input.invoiceId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.funderOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const invoice = await client.query<{
        id: string;
        organization_id: string;
        state: string;
        version: number;
        invoice_amount: string;
        asset_code: string;
        asset_contract: string;
        asset_decimals: number;
        issue_date: Date;
        due_at: Date;
        execution_mode: "deterministic_legacy" | "soroban";
      }>(
        "SELECT id,organization_id,state,version,invoice_amount::text,asset_code,asset_contract,asset_decimals,issue_date,due_at,execution_mode FROM invoice.invoices WHERE id=$1 AND organization_id<>$2 FOR UPDATE",
        [input.invoiceId, input.funderOrganizationId],
      );
      const row = invoice.rows[0];
      if (!row) throw new OfferError("OPPORTUNITY_NOT_FOUND");
      if (row.version !== input.expectedInvoiceVersion)
        throw new OfferError("VERSION_CONFLICT");
      if (!["verified", "offer_made"].includes(row.state))
        throw new OfferError("INVOICE_STATE_CONFLICT");
      if (
        !input.disclosureAccepted ||
        input.disclosureVersion !== sandboxFinancingDisclosure.version
      )
        throw new OfferError("DISCLOSURE_REQUIRED");
      const mandate = await client.query<{
        maximum_single_advance: string;
        maximum_total_exposure: string;
        maximum_tenor_days: number;
      }>(
        "SELECT maximum_single_advance::text,maximum_total_exposure::text,maximum_tenor_days FROM finance.funder_mandates WHERE funder_organization_id=$1 AND asset_contract=$2 AND status='active' FOR UPDATE",
        [input.funderOrganizationId, row.asset_contract],
      );
      const policy = mandate.rows[0];
      if (!policy) throw new OfferError("MANDATE_BLOCKED");
      const tenorDays = Math.ceil(
        (row.due_at.getTime() - row.issue_date.getTime()) / 86_400_000,
      );
      if (tenorDays > policy.maximum_tenor_days)
        throw new OfferError("MANDATE_BLOCKED");
      const asset: AssetIdentity = {
        code: row.asset_code,
        contractId: row.asset_contract,
        decimals: row.asset_decimals,
        network: "testnet",
      };
      try {
        validateFinancingTerms({
          invoiceAmount: money(BigInt(row.invoice_amount), asset),
          advanceAmount: money(BigInt(input.advanceAmount), asset),
          funderRepaymentAmount: money(
            BigInt(input.funderRepaymentAmount),
            asset,
          ),
          platformFeeAmount: money(BigInt(input.platformFeeAmount), asset),
          dueAt: row.due_at,
        });
      } catch {
        throw new OfferError("TERMS_INVALID");
      }
      if (BigInt(input.advanceAmount) > BigInt(policy.maximum_single_advance))
        throw new OfferError("MANDATE_BLOCKED");
      const expiresAt = new Date(input.expiresAt);
      const now = new Date();
      if (
        !Number.isFinite(expiresAt.getTime()) ||
        expiresAt.getTime() < now.getTime() + 5 * 60_000 ||
        expiresAt.getTime() > now.getTime() + 7 * 86_400_000 ||
        expiresAt >= row.due_at
      )
        throw new OfferError("EXPIRY_INVALID");
      const residual = (
        BigInt(row.invoice_amount) -
        BigInt(input.funderRepaymentAmount) -
        BigInt(input.platformFeeAmount)
      ).toString();
      const offerId = randomUUID();
      const commitment = createHash("sha256")
        .update(
          `blockslips:offer:v1:${input.invoiceId}:${row.asset_contract}:${input.advanceAmount}:${input.funderRepaymentAmount}:${input.platformFeeAmount}:${residual}:${expiresAt.toISOString()}`,
        )
        .digest();
      await client.query(
        `INSERT INTO finance.financing_offers(id,organization_id,invoice_id,funder_organization_id,funder_user_id,asset_contract,invoice_amount_snapshot,advance_amount,funder_repayment_amount,platform_fee_amount,seller_residual_amount,terms_commitment,disclosure_version,expires_at,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'active',$15,$15)`,
        [
          offerId,
          row.organization_id,
          input.invoiceId,
          input.funderOrganizationId,
          input.actorUserId,
          row.asset_contract,
          row.invoice_amount,
          input.advanceAmount,
          input.funderRepaymentAmount,
          input.platformFeeAmount,
          residual,
          commitment,
          input.disclosureVersion,
          expiresAt,
          now,
        ],
      );
      const updated = row.execution_mode === "soroban" ? null : await client.query<{ version: number }>(
        "UPDATE invoice.invoices SET state='offer_made',version=version+1,updated_at=$2 WHERE id=$1 RETURNING version",
        [input.invoiceId, now],
      );
      const result = await this.record(client, {
        organizationId: input.funderOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: offerId,
        eventType: row.execution_mode === "soroban" ? "finance.offer.chain_prepared" : "finance.offer.created",
        outboxType: row.execution_mode === "soroban" ? "finance.offer.chain-prepared.v1" : "finance.offer.created.v1",
        detail: { invoiceId: input.invoiceId, version: 1 },
        payload: {
          offerId,
          invoiceId: input.invoiceId,
          sellerOrganizationId: row.organization_id,
          funderOrganizationId: input.funderOrganizationId,
        },
        correlationId: input.correlationId,
        now,
        offer: {
          id: offerId,
          state: "active",
          version: 1,
          route: `/app/organizations/${input.funderOrganizationId}/funder/opportunities/${input.invoiceId}`,
        },
        invoice: {
          id: input.invoiceId,
          state: row.execution_mode === "soroban" ? row.state : "offer_made",
          version: row.execution_mode === "soroban" ? row.version : updated!.rows[0]!.version,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.funderOrganizationId, key, result],
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505" &&
        "constraint" in error &&
        error.constraint === "one_active_offer_per_funder_invoice_idx"
      )
        throw new OfferError("OFFER_STATE_CONFLICT");
      throw error;
    } finally {
      client.release();
    }
  }

  public async sellerOffers(
    sellerOrganizationId: string,
    invoiceId: string,
  ): Promise<{
    invoice: {
      id: string;
      reference: string;
      state: string;
      version: number;
      amountBaseUnits: string;
      assetCode: string;
      assetDecimals: number;
      executionMode: "deterministic_legacy" | "soroban";
    };
    offers: OfferView[];
    disclosure: typeof sandboxFinancingDisclosure & { commitment: string };
  } | null> {
    const invoice = await this.pool.query<{
      id: string;
      invoice_number: string;
      state: string;
      version: number;
      invoice_amount: string;
      asset_code: string;
      asset_decimals: number;
      execution_mode: "deterministic_legacy" | "soroban";
    }>(
      "SELECT id,invoice_number,state,version,invoice_amount::text,asset_code,asset_decimals,execution_mode FROM invoice.invoices WHERE organization_id=$1 AND id=$2",
      [sellerOrganizationId, invoiceId],
    );
    const row = invoice.rows[0];
    if (!row) return null;
    const offers = await this.pool.query<OfferRow>(
      `${this.offerSelect()} WHERE o.organization_id=$1 AND o.invoice_id=$2 AND o.state IN('active','accepted','superseded') ORDER BY CASE o.state WHEN 'accepted' THEN 0 WHEN 'active' THEN 1 ELSE 2 END,o.created_at,o.id`,
      [sellerOrganizationId, invoiceId],
    );
    return {
      invoice: {
        id: row.id,
        reference: row.invoice_number,
        state: row.state,
        version: row.version,
        amountBaseUnits: row.invoice_amount,
        assetCode: row.asset_code,
        assetDecimals: row.asset_decimals,
        executionMode: row.execution_mode,
      },
      offers: offers.rows.map((row) => this.mapOffer(row)),
      disclosure: {
        ...sandboxFinancingDisclosure,
        commitment: sandboxFinancingDisclosureCommitment,
      },
    };
  }

  public async acceptOffer(input: {
    sellerOrganizationId: string;
    actorUserId: string;
    invoiceId: string;
    offerId: string;
    expectedInvoiceVersion: number;
    expectedOfferVersion: number;
    termsCommitment: string;
    disclosureAccepted: boolean;
    disclosureVersion: string;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<OfferCommandResult> {
    const client = await this.pool.connect();
    const key = `offer:accept:${input.actorUserId}:${input.offerId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.sellerOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const invoice = await client.query<{ state: string; version: number; execution_mode: "deterministic_legacy" | "soroban" }>(
        "SELECT state,version,execution_mode FROM invoice.invoices WHERE organization_id=$1 AND id=$2 FOR UPDATE",
        [input.sellerOrganizationId, input.invoiceId],
      );
      const inv = invoice.rows[0];
      if (!inv) throw new OfferError("INVOICE_NOT_FOUND");
      if (inv.version !== input.expectedInvoiceVersion)
        throw new OfferError("VERSION_CONFLICT");
      if (inv.execution_mode === "soroban")
        throw new OfferError("CHAIN_EXECUTION_REQUIRED");
      if (inv.state !== "offer_made")
        throw new OfferError("INVOICE_STATE_CONFLICT");
      const offer = await client.query<OfferRow>(
        `${this.offerSelect()} WHERE o.organization_id=$1 AND o.invoice_id=$2 AND o.id=$3 FOR UPDATE OF o`,
        [input.sellerOrganizationId, input.invoiceId, input.offerId],
      );
      const selected = offer.rows[0];
      if (!selected) throw new OfferError("OFFER_NOT_FOUND");
      if (selected.version !== input.expectedOfferVersion)
        throw new OfferError("VERSION_CONFLICT");
      if (selected.state !== "active")
        throw new OfferError("OFFER_STATE_CONFLICT");
      if (selected.expires_at <= new Date())
        throw new OfferError("OFFER_EXPIRED");
      if (
        selected.terms_commitment.toString("hex") !== input.termsCommitment ||
        !input.disclosureAccepted ||
        input.disclosureVersion !== sandboxFinancingDisclosure.version
      )
        throw new OfferError("DISCLOSURE_REQUIRED");
      const mandate = await client.query<{ maximum_total_exposure: string }>(
        "SELECT maximum_total_exposure::text FROM finance.funder_mandates WHERE funder_organization_id=$1 AND asset_contract=$2 AND status='active' FOR UPDATE",
        [
          selected.funder_organization_id,
          (
            await client.query<{ asset_contract: string }>(
              "SELECT asset_contract FROM finance.financing_offers WHERE id=$1",
              [input.offerId],
            )
          ).rows[0]!.asset_contract,
        ],
      );
      const limit = mandate.rows[0];
      if (!limit) throw new OfferError("MANDATE_BLOCKED");
      const reserved = await client.query<{ total: string }>(
        "SELECT COALESCE(sum(amount),0)::text total FROM finance.exposure_reservations WHERE funder_organization_id=$1 AND state IN('reserved','funded')",
        [selected.funder_organization_id],
      );
      if (
        BigInt(reserved.rows[0]!.total) + BigInt(selected.advance_amount) >
        BigInt(limit.maximum_total_exposure)
      )
        throw new OfferError("EXPOSURE_LIMIT_EXCEEDED");
      const now = new Date();
      await client.query(
        "INSERT INTO finance.exposure_reservations(id,funder_organization_id,invoice_id,offer_id,asset_contract,amount,state,created_at,updated_at) SELECT $1,funder_organization_id,invoice_id,id,asset_contract,advance_amount,'reserved',$2,$2 FROM finance.financing_offers WHERE id=$3",
        [randomUUID(), now, input.offerId],
      );
      await client.query(
        "UPDATE finance.financing_offers SET state='accepted',accepted_by_user_id=$2,accepted_at=$3,version=version+1,updated_at=$3 WHERE id=$1",
        [input.offerId, input.actorUserId, now],
      );
      await client.query(
        "UPDATE finance.financing_offers SET state='superseded',version=version+1,updated_at=$2 WHERE invoice_id=$1 AND id<>$3 AND state='active'",
        [input.invoiceId, now, input.offerId],
      );
      const updated = await client.query<{ version: number }>(
        "UPDATE invoice.invoices SET state='offer_accepted',version=version+1,updated_at=$2 WHERE id=$1 RETURNING version",
        [input.invoiceId, now],
      );
      const result = await this.record(client, {
        organizationId: input.sellerOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: input.offerId,
        eventType: "finance.offer.accepted",
        outboxType: "finance.offer.accepted.v1",
        detail: {
          invoiceId: input.invoiceId,
          offerVersion: selected.version + 1,
        },
        payload: {
          offerId: input.offerId,
          invoiceId: input.invoiceId,
          funderOrganizationId: selected.funder_organization_id,
        },
        correlationId: input.correlationId,
        now,
        offer: {
          id: input.offerId,
          state: "accepted",
          version: selected.version + 1,
          route: `/app/organizations/${input.sellerOrganizationId}/seller/invoices/${input.invoiceId}/offers`,
        },
        invoice: {
          id: input.invoiceId,
          state: "offer_accepted",
          version: updated.rows[0]!.version,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=200,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.sellerOrganizationId, key, result],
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

  public async withdrawOffer(input: {
    funderOrganizationId: string;
    actorUserId: string;
    offerId: string;
    expectedOfferVersion: number;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<OfferCommandResult> {
    const client = await this.pool.connect();
    const key = `offer:withdraw:${input.actorUserId}:${input.offerId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.funderOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const offer = await client.query<{
        invoice_id: string;
        state: string;
        version: number;
      }>(
        "SELECT invoice_id,state,version FROM finance.financing_offers WHERE id=$1 AND funder_organization_id=$2 FOR UPDATE",
        [input.offerId, input.funderOrganizationId],
      );
      const selected = offer.rows[0];
      if (!selected) throw new OfferError("OFFER_NOT_FOUND");
      if (selected.version !== input.expectedOfferVersion)
        throw new OfferError("VERSION_CONFLICT");
      if (selected.state !== "active")
        throw new OfferError("OFFER_STATE_CONFLICT");
      const invoice = await client.query<{ state: string; version: number }>(
        "SELECT state,version FROM invoice.invoices WHERE id=$1 FOR UPDATE",
        [selected.invoice_id],
      );
      const now = new Date();
      await client.query(
        "UPDATE finance.financing_offers SET state='withdrawn',withdrawn_at=$2,version=version+1,updated_at=$2 WHERE id=$1",
        [input.offerId, now],
      );
      const active = await client.query(
        "SELECT 1 FROM finance.financing_offers WHERE invoice_id=$1 AND state='active' LIMIT 1",
        [selected.invoice_id],
      );
      let invoiceState = invoice.rows[0]!.state;
      let invoiceVersion = invoice.rows[0]!.version;
      if (!active.rowCount && invoiceState === "offer_made") {
        const updated = await client.query<{ version: number }>(
          "UPDATE invoice.invoices SET state='verified',version=version+1,updated_at=$2 WHERE id=$1 RETURNING version",
          [selected.invoice_id, now],
        );
        invoiceState = "verified";
        invoiceVersion = updated.rows[0]!.version;
      }
      const result = await this.record(client, {
        organizationId: input.funderOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: input.offerId,
        eventType: "finance.offer.withdrawn",
        outboxType: "finance.offer.withdrawn.v1",
        detail: { version: selected.version + 1 },
        payload: { offerId: input.offerId, invoiceId: selected.invoice_id },
        correlationId: input.correlationId,
        now,
        offer: {
          id: input.offerId,
          state: "withdrawn",
          version: selected.version + 1,
          route: `/app/organizations/${input.funderOrganizationId}/funder/offers`,
        },
        invoice: {
          id: selected.invoice_id,
          state: invoiceState,
          version: invoiceVersion,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=200,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.funderOrganizationId, key, result],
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

  public async expireDue(limit = 50): Promise<{ expired: number }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const due = await client.query<{
        id: string;
        invoice_id: string;
        funder_organization_id: string;
        version: number;
      }>(
        "SELECT id,invoice_id,funder_organization_id,version FROM finance.financing_offers WHERE state='active' AND expires_at<=clock_timestamp() ORDER BY expires_at,id FOR UPDATE SKIP LOCKED LIMIT $1",
        [limit],
      );
      for (const offer of due.rows) {
        const now = new Date();
        await client.query(
          "UPDATE finance.financing_offers SET state='expired',expired_at=$2,version=version+1,updated_at=$2 WHERE id=$1",
          [offer.id, now],
        );
        const invoice = await client.query<{
          state: string;
          version: number;
          organization_id: string;
        }>(
          "SELECT state,version,organization_id FROM invoice.invoices WHERE id=$1 FOR UPDATE",
          [offer.invoice_id],
        );
        const active = await client.query(
          "SELECT 1 FROM finance.financing_offers WHERE invoice_id=$1 AND state='active' LIMIT 1",
          [offer.invoice_id],
        );
        if (!active.rowCount && invoice.rows[0]?.state === "offer_made")
          await client.query(
            "UPDATE invoice.invoices SET state='verified',version=version+1,updated_at=$2 WHERE id=$1",
            [offer.invoice_id, now],
          );
        await client.query(
          "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,actor_type,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,NULL,'system','finance.offer.expired','financing_offer',$3,$4,$5,$6)",
          [
            randomUUID(),
            offer.funder_organization_id,
            offer.id,
            `offer-expiry:${offer.id}`,
            { version: offer.version + 1 },
            now,
          ],
        );
        await client.query(
          "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'financing_offer',$2,'finance.offer.expired.v1',$3,$4)",
          [
            randomUUID(),
            offer.id,
            { offerId: offer.id, invoiceId: offer.invoice_id },
            now,
          ],
        );
      }
      await client.query("COMMIT");
      return { expired: due.rowCount ?? 0 };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private async exposure(
    funderOrganizationId: string,
    assetContract?: string,
  ): Promise<{ reserved: string; available: string }> {
    const result = await this.pool.query<{
      maximum_total_exposure: string;
      reserved: string;
    }>(
      `SELECT mandate.maximum_total_exposure::text,COALESCE((SELECT sum(res.amount) FROM finance.exposure_reservations res WHERE res.funder_organization_id=mandate.funder_organization_id AND res.asset_contract=mandate.asset_contract AND res.state IN('reserved','funded')),0)::text reserved FROM finance.funder_mandates mandate WHERE mandate.funder_organization_id=$1 AND mandate.status='active' ${assetContract ? "AND mandate.asset_contract=$2" : ""} ORDER BY mandate.asset_contract LIMIT 1`,
      assetContract
        ? [funderOrganizationId, assetContract]
        : [funderOrganizationId],
    );
    const row = result.rows[0];
    if (!row) return { reserved: "0", available: "0" };
    return {
      reserved: row.reserved,
      available: (
        BigInt(row.maximum_total_exposure) - BigInt(row.reserved)
      ).toString(),
    };
  }
  private opportunitySelect() {
    return `SELECT i.id invoice_id,i.invoice_number,i.version invoice_version,i.organization_id seller_organization_id,seller.display_name seller_label,buyer.display_label buyer_label,i.invoice_amount::text,i.asset_code,i.asset_contract,i.asset_decimals,i.issue_date::text,i.due_at::date::text due_date,i.execution_mode,mandate.maximum_single_advance::text,mandate.maximum_total_exposure::text,mandate.maximum_tenor_days FROM invoice.invoices i JOIN platform.organizations seller ON seller.id=i.organization_id JOIN platform.buyers buyer ON buyer.organization_id=i.organization_id AND buyer.id=i.buyer_id JOIN finance.funder_mandates mandate ON mandate.funder_organization_id=$1 AND mandate.asset_contract=i.asset_contract AND mandate.status='active' LEFT JOIN stellar.invoice_contracts execution_contract ON execution_contract.invoice_id=i.id AND execution_contract.execution_mode='soroban' JOIN platform.wallet_bindings wallet ON wallet.organization_id=$1 AND wallet.network=COALESCE(execution_contract.network,'testnet') AND wallet.status='active' JOIN compliance.qualifications qualification ON qualification.subject_organization_id=$1 AND qualification.qualification='funder' AND qualification.state='active' AND qualification.effective_at<=clock_timestamp() AND qualification.expires_at>clock_timestamp()`;
  }
  private offerSelect() {
    return `SELECT o.id,o.organization_id,o.invoice_id,o.funder_organization_id,funder.display_name funder_label,o.advance_amount::text,o.funder_repayment_amount::text,o.platform_fee_amount::text,o.seller_residual_amount::text,o.expires_at,o.state,o.version,o.created_at,o.terms_commitment FROM finance.financing_offers o JOIN platform.organizations funder ON funder.id=o.funder_organization_id`;
  }
  private mapOpportunity(
    row: OpportunityRow,
    funderOrganizationId: string,
  ): OpportunityItem {
    const tenor = Math.round(
      (new Date(`${row.due_date}T00:00:00Z`).getTime() -
        new Date(`${row.issue_date}T00:00:00Z`).getTime()) /
        86_400_000,
    );
    return {
      invoiceId: row.invoice_id,
      sellerDisplayLabel: row.seller_label,
      invoiceReference: row.invoice_number,
      invoiceVersion: row.invoice_version,
      buyerDisplayLabel: row.buyer_label,
      amount: {
        baseUnits: row.invoice_amount,
        decimals: row.asset_decimals,
        display: this.format(row.invoice_amount, row.asset_decimals),
        assetCode: row.asset_code,
        assetContract: row.asset_contract,
      },
      dueDate: row.due_date,
      executionMode: row.execution_mode,
      tenorDays: tenor,
      route: `/app/organizations/${funderOrganizationId}/funder/opportunities/${row.invoice_id}`,
    };
  }
  private mapOffer(row: OfferRow): OfferView {
    return {
      id: row.id,
      funderOrganizationId: row.funder_organization_id,
      funderDisplayLabel: row.funder_label,
      state: row.state,
      version: row.version,
      advanceAmount: row.advance_amount,
      funderRepaymentAmount: row.funder_repayment_amount,
      platformFeeAmount: row.platform_fee_amount,
      sellerResidualAmount: row.seller_residual_amount,
      expiresAt: row.expires_at.toISOString(),
      createdAt: row.created_at.toISOString(),
      termsCommitment: row.terms_commitment.toString("hex"),
    };
  }
  private async reserve(
    client: PoolClient,
    organizationId: string,
    key: string,
    hash: Buffer,
  ): Promise<OfferCommandResult | null> {
    const inserted = await client.query(
      "INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key",
      [organizationId, key, hash],
    );
    if (inserted.rowCount) return null;
    const existing = await client.query<{
      request_hash: Buffer;
      status: string;
      response_body: OfferCommandResult;
    }>(
      "SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",
      [organizationId, key],
    );
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(hash))
      throw new OfferError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body)
      throw new OfferError("IDEMPOTENCY_IN_PROGRESS");
    return { ...row.response_body, replayed: true };
  }
  private async record(
    client: PoolClient,
    input: {
      organizationId: string;
      actorUserId: string;
      aggregateId: string;
      eventType: string;
      outboxType: string;
      detail: object;
      payload: object;
      correlationId: string;
      now: Date;
      offer: { id: string; state: string; version: number; route: string };
      invoice: { id: string; state: string; version: number };
    },
  ): Promise<OfferCommandResult> {
    const auditEventId = randomUUID();
    await client.query(
      "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'financing_offer',$5,$6,$7,$8)",
      [
        auditEventId,
        input.organizationId,
        input.actorUserId,
        input.eventType,
        input.aggregateId,
        input.correlationId,
        input.detail,
        input.now,
      ],
    );
    await client.query(
      "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'financing_offer',$2,$3,$4,$5)",
      [
        randomUUID(),
        input.aggregateId,
        input.outboxType,
        input.payload,
        input.now,
      ],
    );
    return {
      replayed: false,
      offer: input.offer,
      invoice: input.invoice,
      auditEventId,
    };
  }
  private format(base: string, decimals: number) {
    const padded = base.padStart(decimals + 1, "0");
    return `${padded.slice(0, -decimals) || "0"}${decimals ? `.${padded.slice(-decimals)}` : ""}`;
  }
}
