import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export const sandboxRepaymentDisclosure = Object.freeze({
  version: "sandbox-repayment-disclosure-v1",
  text: "This payment uses fictional Testnet balances and a deterministic sandbox ledger adapter. It transfers no real value and creates no real payment or lending claim.",
});

const platformOrganizationId = "10000000-0000-4000-8000-000000000005";

export type WaterfallAllocation = Readonly<{
  accepted: bigint;
  principal: bigint;
  financingCharge: bigint;
  platformFee: bigint;
  sellerResidual: bigint;
}>;

export function allocateRepayment(input: {
  requested: bigint;
  invoiceAmount: bigint;
  advancePrincipal: bigint;
  funderRepayment: bigint;
  platformFee: bigint;
  totalRepaid: bigint;
  principalPaid: bigint;
  financingChargePaid: bigint;
  platformFeePaid: bigint;
}): WaterfallAllocation {
  const positive = Object.values(input).every((value) => value >= 0n);
  if (
    !positive ||
    input.requested <= 0n ||
    input.funderRepayment < input.advancePrincipal
  )
    throw new RepaymentError("AMOUNT_INVALID");
  const outstanding = input.invoiceAmount - input.totalRepaid;
  if (outstanding <= 0n) throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
  const accepted =
    input.requested < outstanding ? input.requested : outstanding;
  const principalRemaining = input.advancePrincipal - input.principalPaid;
  const principal =
    accepted < principalRemaining ? accepted : principalRemaining;
  const afterPrincipal = accepted - principal;
  const chargeTarget = input.funderRepayment - input.advancePrincipal;
  const chargeRemaining = chargeTarget - input.financingChargePaid;
  const financingCharge =
    afterPrincipal < chargeRemaining ? afterPrincipal : chargeRemaining;
  const afterCharge = afterPrincipal - financingCharge;
  const feeRemaining = input.platformFee - input.platformFeePaid;
  const platformFee = afterCharge < feeRemaining ? afterCharge : feeRemaining;
  const sellerResidual = afterCharge - platformFee;
  if (
    [
      principalRemaining,
      chargeRemaining,
      feeRemaining,
      principal,
      financingCharge,
      platformFee,
      sellerResidual,
    ].some((value) => value < 0n)
  )
    throw new RepaymentError("ALLOCATION_INVARIANT_FAILED");
  if (principal + financingCharge + platformFee + sellerResidual !== accepted)
    throw new RepaymentError("ALLOCATION_INVARIANT_FAILED");
  return { accepted, principal, financingCharge, platformFee, sellerResidual };
}

export type RepaymentCommandResult = Readonly<{
  replayed: boolean;
  repayment: { id: string; state: string; version: number; route: string };
  invoice: { id: string; state: string; version: number };
  auditEventId: string;
}>;

export type RepaymentErrorCode =
  | "REPAYMENT_NOT_FOUND"
  | "REPAYMENT_STATE_CONFLICT"
  | "VERSION_CONFLICT"
  | "INSTRUCTION_EXPIRED"
  | "AMOUNT_INVALID"
  | "DISCLOSURE_REQUIRED"
  | "ALLOCATION_INVARIANT_FAILED"
  | "CHAIN_EXECUTION_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSE"
  | "IDEMPOTENCY_IN_PROGRESS";

export class RepaymentError extends Error {
  public constructor(public readonly code: RepaymentErrorCode) {
    super(code);
  }
}

type ContextRow = {
  invoice_id: string;
  invoice_number: string;
  invoice_state: string;
  invoice_version: number;
  execution_mode: "deterministic_legacy" | "soroban";
  seller_organization_id: string;
  seller_label: string;
  invoice_amount: string;
  asset_code: string;
  asset_contract: string;
  asset_decimals: number;
  due_at: Date;
  offer_id: string;
  funder_organization_id: string;
  funder_label: string;
  advance_amount: string;
  funder_repayment_amount: string;
  platform_fee_amount: string;
  seller_residual_amount: string;
  instruction_id: string;
  instruction_state: string;
  instruction_network: "local" | "testnet";
  instruction_version: number;
  destination_contract_address: string;
  payment_reference: string;
  instruction_expires_at: Date;
  payer_wallet_id: string;
  payer_address: string;
  total_repaid: string;
  principal_paid: string;
  financing_charge_paid: string;
  platform_fee_paid: string;
  seller_residual_paid: string;
  totals_version: number;
};

export class RepaymentRepository {
  public constructor(private readonly pool: Pool) {}

  public async context(payerOrganizationId: string, invoiceId: string) {
    const result = await this.pool.query<ContextRow>(this.contextSql(), [
      payerOrganizationId,
      invoiceId,
    ]);
    const row = result.rows[0];
    if (!row) return null;
    const repayments = await this.pool.query<{
      id: string;
      state: string;
      version: number;
      requested_amount: string;
      accepted_amount: string;
      principal_amount: string;
      financing_charge_amount: string;
      platform_fee_amount: string;
      seller_residual_amount: string;
      envelope_hash: Buffer;
      transaction_hash: string | null;
      simulation_ledger: string;
      valid_until_ledger: string;
      created_at: Date;
      updated_at: Date;
    }>(
      "SELECT id,state,version,requested_amount::text,accepted_amount::text,principal_amount::text,financing_charge_amount::text,platform_fee_amount::text,seller_residual_amount::text,envelope_hash,transaction_hash,simulation_ledger::text,valid_until_ledger::text,created_at,updated_at FROM servicing.repayments WHERE invoice_id=$1 ORDER BY created_at DESC,id DESC LIMIT 50",
      [invoiceId],
    );
    const outstanding = (
      BigInt(row.invoice_amount) - BigInt(row.total_repaid)
    ).toString();
    return {
      profile: "sandbox_testnet" as const,
      adapter: "deterministic_sandbox_ledger" as const,
      invoice: {
        id: row.invoice_id,
        reference: row.invoice_number,
        state: row.invoice_state,
        version: row.invoice_version,
        sellerDisplayLabel: row.seller_label,
        amountBaseUnits: row.invoice_amount,
        assetCode: row.asset_code,
        assetContract: row.asset_contract,
        assetDecimals: row.asset_decimals,
        dueAt: row.due_at.toISOString(),
        executionMode: row.execution_mode,
      },
      offer: {
        id: row.offer_id,
        funderOrganizationId: row.funder_organization_id,
        funderDisplayLabel: row.funder_label,
        advancePrincipal: row.advance_amount,
        funderRepayment: row.funder_repayment_amount,
        platformFee: row.platform_fee_amount,
        expectedSellerResidual: row.seller_residual_amount,
      },
      instruction: {
        id: row.instruction_id,
        state: row.instruction_state,
        version: row.instruction_version,
        network: row.instruction_network,
        destinationContractAddress: row.destination_contract_address,
        paymentReference: row.payment_reference,
        expiresAt: row.instruction_expires_at.toISOString(),
        payerAddress: row.payer_address,
      },
      totals: {
        version: row.totals_version,
        totalRepaid: row.total_repaid,
        outstanding,
        principalPaid: row.principal_paid,
        financingChargePaid: row.financing_charge_paid,
        platformFeePaid: row.platform_fee_paid,
        sellerResidualPaid: row.seller_residual_paid,
      },
      repayments: repayments.rows.map((item) => ({
        id: item.id,
        state: item.state,
        version: item.version,
        requestedAmount: item.requested_amount,
        acceptedAmount: item.accepted_amount,
        principalAmount: item.principal_amount,
        financingChargeAmount: item.financing_charge_amount,
        platformFeeAmount: item.platform_fee_amount,
        sellerResidualAmount: item.seller_residual_amount,
        envelopeHash: item.envelope_hash.toString("hex"),
        transactionHash: item.transaction_hash,
        simulationLedger: item.simulation_ledger,
        validUntilLedger: item.valid_until_ledger,
        createdAt: item.created_at.toISOString(),
        updatedAt: item.updated_at.toISOString(),
      })),
      disclosure: sandboxRepaymentDisclosure,
    };
  }

  public async prepare(input: {
    payerOrganizationId: string;
    actorUserId: string;
    invoiceId: string;
    expectedInvoiceVersion: number;
    requestedAmount: string;
    disclosureAccepted: boolean;
    disclosureVersion: string;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<RepaymentCommandResult> {
    const client = await this.pool.connect();
    const key = `repayment:prepare:${input.actorUserId}:${input.invoiceId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.payerOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const locked = await client.query<ContextRow>(
        `${this.contextSql()} FOR UPDATE OF i,pi,rt`,
        [input.payerOrganizationId, input.invoiceId],
      );
      const row = locked.rows[0];
      if (!row) throw new RepaymentError("REPAYMENT_NOT_FOUND");
      if (row.invoice_version !== input.expectedInvoiceVersion)
        throw new RepaymentError("VERSION_CONFLICT");
      if (row.execution_mode === "soroban")
        throw new RepaymentError("CHAIN_EXECUTION_REQUIRED");
      if (
        !["advanced", "partially_repaid", "past_due", "defaulted"].includes(
          row.invoice_state,
        ) ||
        row.instruction_state !== "issued"
      )
        throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
      if (row.instruction_expires_at <= new Date())
        throw new RepaymentError("INSTRUCTION_EXPIRED");
      if (
        !input.disclosureAccepted ||
        input.disclosureVersion !== sandboxRepaymentDisclosure.version
      )
        throw new RepaymentError("DISCLOSURE_REQUIRED");
      let requested: bigint;
      try {
        requested = BigInt(input.requestedAmount);
      } catch {
        throw new RepaymentError("AMOUNT_INVALID");
      }
      const allocation = allocateRepayment({
        requested,
        invoiceAmount: BigInt(row.invoice_amount),
        advancePrincipal: BigInt(row.advance_amount),
        funderRepayment: BigInt(row.funder_repayment_amount),
        platformFee: BigInt(row.platform_fee_amount),
        totalRepaid: BigInt(row.total_repaid),
        principalPaid: BigInt(row.principal_paid),
        financingChargePaid: BigInt(row.financing_charge_paid),
        platformFeePaid: BigInt(row.platform_fee_paid),
      });
      const now = new Date();
      const ledger = Math.floor(now.getTime() / 5_000);
      const repaymentId = randomUUID();
      const envelopeHash = createHash("sha256")
        .update("blockslips:sandbox-repayment-envelope:v1")
        .update(repaymentId)
        .update(row.invoice_id)
        .update(row.payment_reference)
        .update(input.requestedAmount)
        .update(allocation.accepted.toString())
        .update(String(ledger))
        .digest();
      await client.query(
        "INSERT INTO servicing.repayments(id,organization_id,seller_organization_id,funder_organization_id,invoice_id,offer_id,payment_instruction_id,network,asset_contract,payer_address,requested_amount,accepted_amount,principal_amount,financing_charge_amount,platform_fee_amount,seller_residual_amount,envelope_hash,simulation_ledger,valid_until_ledger,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,'testnet',$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,'prepared',$19,$19)",
        [
          repaymentId,
          input.payerOrganizationId,
          row.seller_organization_id,
          row.funder_organization_id,
          row.invoice_id,
          row.offer_id,
          row.instruction_id,
          row.asset_contract,
          row.payer_address,
          input.requestedAmount,
          allocation.accepted.toString(),
          allocation.principal.toString(),
          allocation.financingCharge.toString(),
          allocation.platformFee.toString(),
          allocation.sellerResidual.toString(),
          envelopeHash,
          ledger,
          ledger + 120,
          now,
        ],
      );
      const result = await this.record(client, {
        organizationId: input.payerOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: repaymentId,
        eventType: "servicing.repayment.prepared",
        outboxType: "servicing.repayment.prepared.v1",
        correlationId: input.correlationId,
        now,
        detail: {
          invoiceId: row.invoice_id,
          acceptedAmount: allocation.accepted.toString(),
        },
        payload: {
          repaymentId,
          invoiceId: row.invoice_id,
          envelopeHash: envelopeHash.toString("hex"),
        },
        repayment: {
          id: repaymentId,
          state: "prepared",
          version: 1,
          route: `/app/organizations/${input.payerOrganizationId}/buyer/repayments/${row.invoice_id}`,
        },
        invoice: {
          id: row.invoice_id,
          state: row.invoice_state,
          version: row.invoice_version,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.payerOrganizationId, key, result],
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      await client.query("ROLLBACK");
      if (
        typeof error === "object" &&
        error !== null &&
        "code" in error &&
        error.code === "23505"
      )
        throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
      throw error;
    } finally {
      client.release();
    }
  }

  public async authorize(input: {
    payerOrganizationId: string;
    actorUserId: string;
    repaymentId: string;
    expectedVersion: number;
    walletAuthorizationConfirmed: boolean;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<RepaymentCommandResult> {
    const client = await this.pool.connect();
    const key = `repayment:authorize:${input.actorUserId}:${input.repaymentId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(
        client,
        input.payerOrganizationId,
        key,
        input.requestHash,
      );
      if (replay) {
        await client.query("COMMIT");
        return replay;
      }
      const current = await client.query<{
        id: string;
        invoice_id: string;
        state: string;
        version: number;
        invoice_state: string;
        invoice_version: number;
        execution_mode: "deterministic_legacy" | "soroban";
      }>(
        "SELECT r.id,r.invoice_id,r.state,r.version,i.state invoice_state,i.version invoice_version,i.execution_mode FROM servicing.repayments r JOIN invoice.invoices i ON i.id=r.invoice_id WHERE r.id=$1 AND r.organization_id=$2 FOR UPDATE OF r,i",
        [input.repaymentId, input.payerOrganizationId],
      );
      const row = current.rows[0];
      if (!row) throw new RepaymentError("REPAYMENT_NOT_FOUND");
      if (row.version !== input.expectedVersion)
        throw new RepaymentError("VERSION_CONFLICT");
      if (
        row.state !== "prepared" ||
        !["advanced", "partially_repaid", "past_due", "defaulted"].includes(
          row.invoice_state,
        )
      )
        throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
      if (row.execution_mode === "soroban")
        throw new RepaymentError("CHAIN_EXECUTION_REQUIRED");
      if (!input.walletAuthorizationConfirmed)
        throw new RepaymentError("DISCLOSURE_REQUIRED");
      const now = new Date();
      const updated = await client.query<{ version: number }>(
        "UPDATE servicing.repayments SET state='signed',version=version+1,signed_at=$2,updated_at=$2 WHERE id=$1 RETURNING version",
        [row.id, now],
      );
      const result = await this.record(client, {
        organizationId: input.payerOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: row.id,
        eventType: "servicing.repayment.signed",
        outboxType: "servicing.repayment.signed.v1",
        correlationId: input.correlationId,
        now,
        detail: { invoiceId: row.invoice_id },
        payload: { repaymentId: row.id, invoiceId: row.invoice_id },
        repayment: {
          id: row.id,
          state: "signed",
          version: updated.rows[0]!.version,
          route: `/app/organizations/${input.payerOrganizationId}/buyer/repayments/${row.invoice_id}`,
        },
        invoice: {
          id: row.invoice_id,
          state: row.invoice_state,
          version: row.invoice_version,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=202,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
        [input.payerOrganizationId, key, result],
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

  public async processNext(
    mode: "confirmed" | "unknown" = "confirmed",
    targetRepaymentId?: string,
  ): Promise<{ processed: boolean; repaymentId?: string; state?: string }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const selected = await client.query<{
        id: string;
        organization_id: string;
        seller_organization_id: string;
        funder_organization_id: string;
        invoice_id: string;
        offer_id: string;
        payment_instruction_id: string;
        state: string;
        asset_contract: string;
        accepted_amount: string;
        principal_amount: string;
        financing_charge_amount: string;
        platform_fee_amount: string;
        seller_residual_amount: string;
        envelope_hash: Buffer;
        simulation_ledger: string;
      }>(
        "SELECT id,organization_id,seller_organization_id,funder_organization_id,invoice_id,offer_id,payment_instruction_id,state,asset_contract,accepted_amount::text,principal_amount::text,financing_charge_amount::text,platform_fee_amount::text,seller_residual_amount::text,envelope_hash,simulation_ledger::text FROM servicing.repayments WHERE state IN('signed','submitted','outcome_unknown') AND ($1::uuid IS NULL OR id=$1) ORDER BY updated_at,id FOR UPDATE SKIP LOCKED LIMIT 1",
        [targetRepaymentId ?? null],
      );
      const row = selected.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return { processed: false };
      }
      const now = new Date();
      const txHash = createHash("sha256")
        .update("blockslips:sandbox-repayment-ledger:v1")
        .update(row.id)
        .update(row.envelope_hash)
        .digest("hex");
      if (mode === "unknown") {
        await client.query(
          "UPDATE servicing.repayments SET state='outcome_unknown',version=version+1,submitted_at=COALESCE(submitted_at,$2),provider_request_id=$3,attempts=attempts+1,updated_at=$2 WHERE id=$1",
          [row.id, now, `sandbox-request:${row.id}`],
        );
        await client.query("COMMIT");
        return {
          processed: true,
          repaymentId: row.id,
          state: "outcome_unknown",
        };
      }
      const totals = await client.query<{
        total_repaid: string;
        principal_paid: string;
        financing_charge_paid: string;
        platform_fee_paid: string;
        seller_residual_paid: string;
      }>(
        "SELECT total_repaid::text,principal_paid::text,financing_charge_paid::text,platform_fee_paid::text,seller_residual_paid::text FROM servicing.repayment_totals WHERE invoice_id=$1 FOR UPDATE",
        [row.invoice_id],
      );
      const total = totals.rows[0];
      if (!total) throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
      const invoice = await client.query<{
        state: string;
        version: number;
        invoice_amount: string;
      }>(
        "SELECT state,version,invoice_amount::text FROM invoice.invoices WHERE id=$1 FOR UPDATE",
        [row.invoice_id],
      );
      const invoiceRow = invoice.rows[0];
      if (
        !invoiceRow ||
        !["advanced", "partially_repaid", "past_due", "defaulted"].includes(
          invoiceRow.state,
        )
      )
        throw new RepaymentError("REPAYMENT_STATE_CONFLICT");
      const newTotal = BigInt(total.total_repaid) + BigInt(row.accepted_amount);
      if (newTotal > BigInt(invoiceRow.invoice_amount))
        throw new RepaymentError("ALLOCATION_INVARIANT_FAILED");
      const fullyRepaid = newTotal === BigInt(invoiceRow.invoice_amount);
      const nextState = fullyRepaid
        ? "settled"
        : ["past_due", "defaulted"].includes(invoiceRow.state)
          ? invoiceRow.state
          : "partially_repaid";
      await client.query(
        "UPDATE servicing.repayment_totals SET total_repaid=total_repaid+$2,principal_paid=principal_paid+$3,financing_charge_paid=financing_charge_paid+$4,platform_fee_paid=platform_fee_paid+$5,seller_residual_paid=seller_residual_paid+$6,version=version+1,updated_at=$7 WHERE invoice_id=$1",
        [
          row.invoice_id,
          row.accepted_amount,
          row.principal_amount,
          row.financing_charge_amount,
          row.platform_fee_amount,
          row.seller_residual_amount,
          now,
        ],
      );
      await client.query(
        "UPDATE servicing.repayments SET state='reconciled',version=version+1,transaction_hash=$2,provider_request_id=$3,signed_at=COALESCE(signed_at,$4),submitted_at=COALESCE(submitted_at,$4),confirmed_at=$4,indexed_at=$4,reconciled_at=$4,attempts=attempts+1,updated_at=$4 WHERE id=$1",
        [row.id, txHash, `sandbox-request:${row.id}`, now],
      );
      let updatedInvoice: { rows: Array<{ version: number }> };
      if (fullyRepaid) {
        await client.query(
          "UPDATE invoice.invoices SET state='repaid',version=version+1,updated_at=$2 WHERE id=$1",
          [row.invoice_id, now],
        );
        updatedInvoice = await client.query<{ version: number }>(
          "UPDATE invoice.invoices SET state='settled',version=version+1,updated_at=$2 WHERE id=$1 RETURNING version",
          [row.invoice_id, now],
        );
      } else {
        updatedInvoice = await client.query<{ version: number }>(
          "UPDATE invoice.invoices SET state=$2,version=version+1,updated_at=$3 WHERE id=$1 RETURNING version",
          [row.invoice_id, nextState, now],
        );
      }
      if (fullyRepaid) {
        await client.query(
          "UPDATE servicing.payment_instructions SET state='used',version=version+1,used_at=$2,updated_at=$2 WHERE id=$1 AND state='issued'",
          [row.payment_instruction_id, now],
        );
        await client.query(
          "UPDATE finance.exposure_reservations SET state='released',updated_at=$2 WHERE offer_id=$1 AND state='funded'",
          [row.offer_id, now],
        );
      }
      await client.query(
        "INSERT INTO accounting.ledger_events(id,network,ledger_sequence,transaction_hash,event_index,event_type,payload,observed_at) VALUES($1,'testnet',$2,$3,0,'repayment_allocated_v1',$4,$5)",
        [
          randomUUID(),
          BigInt(row.simulation_ledger) + 1n,
          txHash,
          {
            repaymentId: row.id,
            invoiceId: row.invoice_id,
            accepted: row.accepted_amount,
            principal: row.principal_amount,
            financingCharge: row.financing_charge_amount,
            platformFee: row.platform_fee_amount,
            sellerResidual: row.seller_residual_amount,
            adapter: "deterministic_sandbox_ledger",
          },
          now,
        ],
      );
      await this.insertJournals(client, row, txHash, now);
      await client.query(
        "INSERT INTO platform.audit_events(id,organization_id,actor_type,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,'system','servicing.repayment.reconciled','repayment',$3,$4,$5,$6)",
        [
          randomUUID(),
          row.organization_id,
          row.id,
          `worker:${row.id}`,
          {
            invoiceId: row.invoice_id,
            transactionHash: txHash,
            nextState,
            invoiceVersion: updatedInvoice.rows[0]!.version,
          },
          now,
        ],
      );
      await client.query(
        "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'repayment',$2,'servicing.repayment.reconciled.v1',$3,$4)",
        [
          randomUUID(),
          row.id,
          {
            repaymentId: row.id,
            invoiceId: row.invoice_id,
            transactionHash: txHash,
            nextState,
          },
          now,
        ],
      );
      await client.query("COMMIT");
      return { processed: true, repaymentId: row.id, state: "reconciled" };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  public async markPastDue(limit = 50): Promise<{ transitioned: number }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const due = await client.query<{ id: string; organization_id: string }>(
        "SELECT id,organization_id FROM invoice.invoices WHERE state IN('advanced','partially_repaid') AND due_at<clock_timestamp() ORDER BY due_at,id FOR UPDATE SKIP LOCKED LIMIT $1",
        [limit],
      );
      const now = new Date();
      for (const row of due.rows) {
        const ledger = Math.floor(now.getTime() / 5_000);
        await client.query(
          "UPDATE invoice.invoices SET state='past_due',version=version+1,updated_at=$2 WHERE id=$1",
          [row.id, now],
        );
        await client.query(
          "INSERT INTO servicing.past_due_transitions(invoice_id,policy_version,eligible_at,transitioned_at,observed_ledger) SELECT id,'sandbox-past-due-v1',due_at,$2,$3 FROM invoice.invoices WHERE id=$1 ON CONFLICT(invoice_id) DO NOTHING",
          [row.id, now, ledger],
        );
        await client.query(
          "INSERT INTO platform.audit_events(id,organization_id,actor_type,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,'system','servicing.invoice.past-due','invoice',$3,$4,$5,$6)",
          [
            randomUUID(),
            row.organization_id,
            row.id,
            `past-due:${row.id}`,
            { policyVersion: "sandbox-past-due-v1", observedLedger: ledger },
            now,
          ],
        );
        await client.query(
          "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'invoice',$2,'servicing.invoice.past-due.v1',$3,$4)",
          [
            randomUUID(),
            row.id,
            {
              invoiceId: row.id,
              policyVersion: "sandbox-past-due-v1",
              observedLedger: ledger,
            },
            now,
          ],
        );
      }
      await client.query("COMMIT");
      return { transitioned: due.rowCount ?? 0 };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private contextSql() {
    return `SELECT i.id invoice_id,i.invoice_number,i.state invoice_state,i.version invoice_version,i.execution_mode,i.organization_id seller_organization_id,seller.display_name seller_label,i.invoice_amount::text,i.asset_code,i.asset_contract,i.asset_decimals,i.due_at,o.id offer_id,o.funder_organization_id,funder.display_name funder_label,o.advance_amount::text,o.funder_repayment_amount::text,o.platform_fee_amount::text,o.seller_residual_amount::text,pi.id instruction_id,pi.state instruction_state,pi.network instruction_network,pi.version instruction_version,pi.destination_contract_address,pi.payment_reference,pi.expires_at instruction_expires_at,pw.id payer_wallet_id,pw.public_address payer_address,rt.total_repaid::text,rt.principal_paid::text,rt.financing_charge_paid::text,rt.platform_fee_paid::text,rt.seller_residual_paid::text,rt.version totals_version FROM invoice.invoices i JOIN platform.organizations seller ON seller.id=i.organization_id JOIN platform.buyers b ON b.id=i.buyer_id AND b.organization_id=i.organization_id AND b.debtor_organization_id=$1 JOIN finance.financing_offers o ON o.invoice_id=i.id AND o.state='accepted' JOIN platform.organizations funder ON funder.id=o.funder_organization_id JOIN servicing.payment_instructions pi ON pi.invoice_id=i.id AND pi.payer_organization_id=$1 AND pi.state IN('issued','used') JOIN platform.wallet_bindings pw ON pw.organization_id=$1 AND pw.network=pi.network AND pw.status='active' JOIN servicing.repayment_totals rt ON rt.invoice_id=i.id WHERE i.id=$2`;
  }
  private async insertJournals(
    client: PoolClient,
    row: {
      organization_id: string;
      seller_organization_id: string;
      funder_organization_id: string;
      asset_contract: string;
      accepted_amount: string;
      principal_amount: string;
      financing_charge_amount: string;
      platform_fee_amount: string;
      seller_residual_amount: string;
    },
    txHash: string,
    now: Date,
  ) {
    const entries: Array<[string, string, string, string]> = [];
    const pushPair = (
      org: string,
      debitAccount: string,
      creditAccount: string,
      amount: string,
    ) => {
      if (BigInt(amount) > 0n) {
        entries.push(
          [org, debitAccount, amount, "0"],
          [org, creditAccount, "0", amount],
        );
      }
    };
    pushPair(
      row.organization_id,
      "accounts_payable",
      "sandbox_cash",
      row.accepted_amount,
    );
    pushPair(
      row.funder_organization_id,
      "sandbox_cash",
      "invoice_principal_receivable",
      row.principal_amount,
    );
    if (BigInt(row.financing_charge_amount) > 0n) {
      entries.push(
        [
          row.funder_organization_id,
          "sandbox_cash",
          row.financing_charge_amount,
          "0",
        ],
        [
          row.funder_organization_id,
          "financing_income",
          "0",
          row.financing_charge_amount,
        ],
      );
    }
    pushPair(
      platformOrganizationId,
      "sandbox_cash",
      "platform_fee_revenue",
      row.platform_fee_amount,
    );
    pushPair(
      row.seller_organization_id,
      "sandbox_cash",
      "retained_receivable",
      row.seller_residual_amount,
    );
    for (const [organizationId, accountCode, debit, credit] of entries)
      await client.query(
        "INSERT INTO accounting.journal_entries(id,organization_id,transaction_hash,account_code,asset_contract,debit,credit,effective_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          randomUUID(),
          organizationId,
          txHash,
          accountCode,
          row.asset_contract,
          debit,
          credit,
          now,
        ],
      );
  }
  private async reserve(
    client: PoolClient,
    organizationId: string,
    key: string,
    hash: Buffer,
  ): Promise<RepaymentCommandResult | null> {
    const inserted = await client.query(
      "INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key",
      [organizationId, key, hash],
    );
    if (inserted.rowCount) return null;
    const existing = await client.query<{
      request_hash: Buffer;
      status: string;
      response_body: RepaymentCommandResult;
    }>(
      "SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",
      [organizationId, key],
    );
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(hash))
      throw new RepaymentError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body)
      throw new RepaymentError("IDEMPOTENCY_IN_PROGRESS");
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
      correlationId: string;
      now: Date;
      detail: object;
      payload: object;
      repayment: { id: string; state: string; version: number; route: string };
      invoice: { id: string; state: string; version: number };
    },
  ): Promise<RepaymentCommandResult> {
    const auditEventId = randomUUID();
    await client.query(
      "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'repayment',$5,$6,$7,$8)",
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
      "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'repayment',$2,$3,$4,$5)",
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
      repayment: input.repayment,
      invoice: input.invoice,
      auditEventId,
    };
  }
}
