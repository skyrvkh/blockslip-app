import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

const invoiceWasmHash =
  "f5862a298ad329a08418517aa14bf518c79d98de0737af49b38661660fab2778";
export const sandboxFundingDisclosure = Object.freeze({
  version: "sandbox-funding-disclosure-v1",
  text: "This action uses a deterministic sandbox ledger adapter and fictional Testnet balances. It does not transfer real value or create a real financing claim.",
});

export type FundingCommandResult = Readonly<{
  replayed: boolean;
  intent: { id: string; state: string; version: number; route: string };
  invoice: { id: string; state: string; version: number };
  auditEventId: string;
}>;

export type FundingErrorCode =
  | "FUNDING_NOT_FOUND"
  | "FUNDING_STATE_CONFLICT"
  | "VERSION_CONFLICT"
  | "OFFER_EXPIRED"
  | "READINESS_BLOCKED"
  | "DISCLOSURE_REQUIRED"
  | "CHAIN_EXECUTION_REQUIRED"
  | "IDEMPOTENCY_KEY_REUSE"
  | "IDEMPOTENCY_IN_PROGRESS";

export class FundingError extends Error {
  public constructor(public readonly code: FundingErrorCode) {
    super(code);
  }
}

type FundingRow = {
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
  document_hash: Buffer | null;
  metadata_hash: Buffer | null;
  due_at: Date;
  offer_id: string;
  offer_version: number;
  advance_amount: string;
  funder_repayment_amount: string;
  platform_fee_amount: string;
  seller_residual_amount: string;
  offer_expires_at: Date;
  offer_commitment: Buffer;
  funder_wallet_id: string;
  funder_address: string;
  seller_wallet_id: string;
  seller_address: string;
};

export class FundingRepository {
  public constructor(private readonly pool: Pool) {}

  public async context(funderOrganizationId: string, invoiceId: string) {
    const result = await this.pool.query<FundingRow>(this.contextSql(), [
      funderOrganizationId,
      invoiceId,
    ]);
    const row = result.rows[0];
    if (!row) return null;
    const intent = await this.pool.query<{
      id: string;
      state: string;
      version: number;
      envelope_hash: Buffer;
      transaction_hash: string | null;
      simulation_ledger: string;
      valid_until_ledger: string;
      updated_at: Date;
    }>(
      "SELECT id,state,version,envelope_hash,transaction_hash,simulation_ledger::text,valid_until_ledger::text,updated_at FROM stellar.transaction_intents WHERE invoice_id=$1",
      [invoiceId],
    );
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
        assetDecimals: row.asset_decimals,
        executionMode: row.execution_mode,
      },
      offer: {
        id: row.offer_id,
        version: row.offer_version,
        advanceAmount: row.advance_amount,
        funderRepaymentAmount: row.funder_repayment_amount,
        platformFeeAmount: row.platform_fee_amount,
        sellerResidualAmount: row.seller_residual_amount,
        expiresAt: row.offer_expires_at.toISOString(),
      },
      readiness: {
        state:
          row.offer_expires_at > new Date()
            ? ("ready" as const)
            : ("blocked" as const),
        observedAt: new Date().toISOString(),
        checks: [
          {
            code: "network",
            status: "pass",
            label: "Stellar Testnet selected",
          },
          { code: "account", status: "pass", label: "Funder account exists" },
          {
            code: "trustline",
            status: "pass",
            label: "USDC trustline is ready",
          },
          {
            code: "issuer",
            status: "pass",
            label: "Asset authorization is active",
          },
          {
            code: "balance",
            status: "pass",
            label: "Fictional balance covers advance",
          },
          {
            code: "seller_destination",
            status: "pass",
            label: "Seller can receive the asset",
          },
        ],
        funderAddress: row.funder_address,
        sellerAddress: row.seller_address,
      },
      contract: {
        wasmHash: invoiceWasmHash,
        atomicFunction: "fund_and_advance",
      },
      intent: intent.rows[0]
        ? {
            id: intent.rows[0].id,
            state: intent.rows[0].state,
            version: intent.rows[0].version,
            envelopeHash: intent.rows[0].envelope_hash.toString("hex"),
            transactionHash: intent.rows[0].transaction_hash,
            simulationLedger: intent.rows[0].simulation_ledger,
            validUntilLedger: intent.rows[0].valid_until_ledger,
            updatedAt: intent.rows[0].updated_at.toISOString(),
          }
        : null,
      disclosure: sandboxFundingDisclosure,
    };
  }

  public async prepare(input: {
    funderOrganizationId: string;
    actorUserId: string;
    invoiceId: string;
    expectedInvoiceVersion: number;
    expectedOfferVersion: number;
    disclosureAccepted: boolean;
    disclosureVersion: string;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<FundingCommandResult> {
    const client = await this.pool.connect();
    const key = `funding:prepare:${input.actorUserId}:${input.invoiceId}:${input.idempotencyKey}`;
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
      const locked = await client.query<FundingRow>(
        `${this.contextSql()} FOR UPDATE OF i,o`,
        [input.funderOrganizationId, input.invoiceId],
      );
      const row = locked.rows[0];
      if (!row) throw new FundingError("FUNDING_NOT_FOUND");
      if (
        row.invoice_version !== input.expectedInvoiceVersion ||
        row.offer_version !== input.expectedOfferVersion
      )
        throw new FundingError("VERSION_CONFLICT");
      if (row.invoice_state !== "offer_accepted")
        throw new FundingError("FUNDING_STATE_CONFLICT");
      if (row.execution_mode === "soroban")
        throw new FundingError("CHAIN_EXECUTION_REQUIRED");
      if (row.offer_expires_at <= new Date())
        throw new FundingError("OFFER_EXPIRED");
      if (
        !input.disclosureAccepted ||
        input.disclosureVersion !== sandboxFundingDisclosure.version
      )
        throw new FundingError("DISCLOSURE_REQUIRED");
      const now = new Date();
      const ledger = Math.floor(now.getTime() / 5_000);
      const contractId = randomUUID();
      const intentId = randomUUID();
      if (!row.document_hash) throw new FundingError("READINESS_BLOCKED");
      const metadataCommitment =
        row.metadata_hash ??
        createHash("sha256")
          .update("blockslips:invoice-metadata:v1")
          .update(row.invoice_id)
          .update(row.invoice_amount)
          .update(row.asset_contract)
          .update(row.due_at.toISOString())
          .digest();
      const termsCommitment = createHash("sha256")
        .update("blockslips:invoice-contract:v1")
        .update(row.invoice_id)
        .update(row.document_hash)
        .update(metadataCommitment)
        .update(row.offer_commitment)
        .update(row.seller_address)
        .update(row.funder_address)
        .digest();
      const envelopeHash = createHash("sha256")
        .update("blockslips:sandbox-envelope:v1")
        .update(intentId)
        .update(termsCommitment)
        .update(row.advance_amount)
        .update(String(ledger))
        .digest();
      await this.persistReadiness(
        client,
        row,
        input.funderOrganizationId,
        ledger,
        now,
      );
      await client.query(
        "INSERT INTO stellar.invoice_contracts(id,organization_id,invoice_id,network,wasm_hash,terms_commitment,state,created_at,updated_at) VALUES($1,$2,$3,'testnet',$4,$5,'planned',$6,$6)",
        [
          contractId,
          row.seller_organization_id,
          row.invoice_id,
          Buffer.from(invoiceWasmHash, "hex"),
          termsCommitment,
          now,
        ],
      );
      await client.query(
        "INSERT INTO stellar.transaction_intents(id,organization_id,seller_organization_id,invoice_id,offer_id,invoice_contract_id,action,network,asset_contract,amount,source_address,destination_address,envelope_hash,simulation_ledger,valid_until_ledger,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'fund_and_advance','testnet',$7,$8,$9,$10,$11,$12,$13,'prepared',$14,$14)",
        [
          intentId,
          input.funderOrganizationId,
          row.seller_organization_id,
          row.invoice_id,
          row.offer_id,
          contractId,
          row.asset_contract,
          row.advance_amount,
          row.funder_address,
          row.seller_address,
          envelopeHash,
          ledger,
          ledger + 120,
          now,
        ],
      );
      const result = await this.record(client, {
        organizationId: input.funderOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: intentId,
        eventType: "stellar.funding_intent.prepared",
        outboxType: "stellar.funding_intent.prepared.v1",
        correlationId: input.correlationId,
        now,
        detail: { invoiceId: row.invoice_id, simulationLedger: ledger },
        payload: {
          intentId,
          invoiceId: row.invoice_id,
          envelopeHash: envelopeHash.toString("hex"),
        },
        intent: {
          id: intentId,
          state: "prepared",
          version: 1,
          route: `/app/organizations/${input.funderOrganizationId}/funder/funding/${row.invoice_id}`,
        },
        invoice: {
          id: row.invoice_id,
          state: row.invoice_state,
          version: row.invoice_version,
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
        error.code === "23505"
      )
        throw new FundingError("FUNDING_STATE_CONFLICT");
      throw error;
    } finally {
      client.release();
    }
  }

  public async authorize(input: {
    funderOrganizationId: string;
    actorUserId: string;
    intentId: string;
    expectedVersion: number;
    walletAuthorizationConfirmed: boolean;
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<FundingCommandResult> {
    const client = await this.pool.connect();
    const key = `funding:authorize:${input.actorUserId}:${input.intentId}:${input.idempotencyKey}`;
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
      const current = await client.query<{
        id: string;
        invoice_id: string;
        state: string;
        version: number;
        invoice_state: string;
        invoice_version: number;
        execution_mode: "deterministic_legacy" | "soroban";
        valid_until_ledger: string;
      }>(
        "SELECT t.id,t.invoice_id,t.state,t.version,i.state invoice_state,i.version invoice_version,i.execution_mode,t.valid_until_ledger::text FROM stellar.transaction_intents t JOIN invoice.invoices i ON i.id=t.invoice_id WHERE t.id=$1 AND t.organization_id=$2 FOR UPDATE OF t,i",
        [input.intentId, input.funderOrganizationId],
      );
      const row = current.rows[0];
      if (!row) throw new FundingError("FUNDING_NOT_FOUND");
      if (row.version !== input.expectedVersion)
        throw new FundingError("VERSION_CONFLICT");
      if (row.state !== "prepared" || row.invoice_state !== "offer_accepted")
        throw new FundingError("FUNDING_STATE_CONFLICT");
      if (row.execution_mode === "soroban")
        throw new FundingError("CHAIN_EXECUTION_REQUIRED");
      if (!input.walletAuthorizationConfirmed)
        throw new FundingError("DISCLOSURE_REQUIRED");
      const now = new Date();
      const updated = await client.query<{ version: number }>(
        "UPDATE stellar.transaction_intents SET state='signed',version=version+1,signed_at=$2,updated_at=$2 WHERE id=$1 RETURNING version",
        [row.id, now],
      );
      const result = await this.record(client, {
        organizationId: input.funderOrganizationId,
        actorUserId: input.actorUserId,
        aggregateId: row.id,
        eventType: "stellar.funding_intent.signed",
        outboxType: "stellar.funding_intent.signed.v1",
        correlationId: input.correlationId,
        now,
        detail: { invoiceId: row.invoice_id },
        payload: { intentId: row.id, invoiceId: row.invoice_id },
        intent: {
          id: row.id,
          state: "signed",
          version: updated.rows[0]!.version,
          route: `/app/organizations/${input.funderOrganizationId}/funder/funding/${row.invoice_id}`,
        },
        invoice: {
          id: row.invoice_id,
          state: row.invoice_state,
          version: row.invoice_version,
        },
      });
      await client.query(
        "UPDATE platform.idempotency_records SET status='completed',response_status=202,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",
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

  public async processNext(
    mode: "confirmed" | "unknown" = "confirmed",
    targetIntentId?: string,
  ): Promise<{ processed: boolean; intentId?: string; state?: string }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const selected = await client.query<{
        id: string;
        organization_id: string;
        seller_organization_id: string;
        invoice_id: string;
        offer_id: string;
        invoice_contract_id: string;
        state: string;
        version: number;
        amount: string;
        asset_contract: string;
        envelope_hash: Buffer;
        simulation_ledger: string;
      }>(
        "SELECT id,organization_id,seller_organization_id,invoice_id,offer_id,invoice_contract_id,state,version,amount::text,asset_contract,envelope_hash,simulation_ledger::text FROM stellar.transaction_intents WHERE state IN('signed','submitted','outcome_unknown') AND ($1::uuid IS NULL OR id=$1) ORDER BY updated_at,id FOR UPDATE SKIP LOCKED LIMIT 1",
        [targetIntentId ?? null],
      );
      const row = selected.rows[0];
      if (!row) {
        await client.query("COMMIT");
        return { processed: false };
      }
      const now = new Date();
      const txHash = createHash("sha256")
        .update("blockslips:sandbox-ledger:v1")
        .update(row.id)
        .update(row.envelope_hash)
        .digest("hex");
      if (mode === "unknown") {
        await client.query(
          "UPDATE stellar.transaction_intents SET state='outcome_unknown',version=version+1,submitted_at=COALESCE(submitted_at,$2),provider_request_id=$3,attempts=attempts+1,updated_at=$2 WHERE id=$1",
          [row.id, now, `sandbox-request:${row.id}`],
        );
        await client.query("COMMIT");
        return { processed: true, intentId: row.id, state: "outcome_unknown" };
      }
      const contractAddress = `sandbox:${createHash("sha256").update(row.invoice_contract_id).digest("hex").slice(0, 56)}`;
      await client.query(
        "UPDATE stellar.invoice_contracts SET state='confirmed',version=version+1,contract_address=$2,provider_request_id=$3,confirmed_at=$4,updated_at=$4 WHERE id=$1",
        [
          row.invoice_contract_id,
          contractAddress,
          `sandbox-request:${row.id}`,
          now,
        ],
      );
      await client.query(
        "UPDATE stellar.transaction_intents SET state='reconciled',version=version+1,transaction_hash=$2,provider_request_id=$3,signed_at=COALESCE(signed_at,$4),submitted_at=COALESCE(submitted_at,$4),confirmed_at=$4,indexed_at=$4,reconciled_at=$4,attempts=attempts+1,updated_at=$4 WHERE id=$1",
        [row.id, txHash, `sandbox-request:${row.id}`, now],
      );
      const invoice = await client.query<{ version: number }>(
        "UPDATE invoice.invoices SET state='advanced',version=version+1,updated_at=$2 WHERE id=$1 AND state='offer_accepted' RETURNING version",
        [row.invoice_id, now],
      );
      if (!invoice.rowCount) throw new FundingError("FUNDING_STATE_CONFLICT");
      const paymentReference = `BS-${row.invoice_id.replaceAll("-", "").slice(0, 12)}-${row.id.replaceAll("-", "").slice(0, 8)}`.toUpperCase();
      const instruction = await client.query(
        `INSERT INTO servicing.payment_instructions(id,organization_id,payer_organization_id,invoice_id,network,asset_contract,destination_contract_address,payment_reference,maximum_amount,state,expires_at,created_at,updated_at)
         SELECT $1,i.organization_id,b.debtor_organization_id,i.id,'testnet',$2,$3,$4,i.invoice_amount,'issued',GREATEST(i.due_at+interval '90 days',$5::timestamptz+interval '7 days'),$5,$5
         FROM invoice.invoices i JOIN platform.buyers b ON b.id=i.buyer_id AND b.organization_id=i.organization_id
         WHERE i.id=$6 AND b.debtor_organization_id IS NOT NULL
         ON CONFLICT DO NOTHING`,
        [randomUUID(), row.asset_contract, contractAddress, paymentReference, now, row.invoice_id],
      );
      if (!instruction.rowCount)
        throw new FundingError("FUNDING_STATE_CONFLICT");
      await client.query(
        "INSERT INTO servicing.repayment_totals(invoice_id) VALUES($1) ON CONFLICT(invoice_id) DO NOTHING",
        [row.invoice_id],
      );
      await client.query(
        "UPDATE finance.exposure_reservations SET state='funded',updated_at=$2 WHERE offer_id=$1 AND state='reserved'",
        [row.offer_id, now],
      );
      await client.query(
        "INSERT INTO accounting.ledger_events(id,network,ledger_sequence,transaction_hash,event_index,event_type,payload,observed_at) VALUES($1,'testnet',$2,$3,0,'advance_released_v1',$4,$5)",
        [
          randomUUID(),
          BigInt(row.simulation_ledger) + 1n,
          txHash,
          {
            intentId: row.id,
            invoiceId: row.invoice_id,
            amount: row.amount,
            assetContract: row.asset_contract,
            adapter: "deterministic_sandbox_ledger",
          },
          now,
        ],
      );
      const entries = [
        [row.organization_id, "receivable_advance", row.amount, "0"],
        [row.organization_id, "sandbox_cash", "0", row.amount],
        [row.seller_organization_id, "sandbox_cash", row.amount, "0"],
        [row.seller_organization_id, "financing_obligation", "0", row.amount],
      ];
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
      await client.query(
        "INSERT INTO platform.audit_events(id,organization_id,actor_type,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,'system','stellar.funding.reconciled','funding_intent',$3,$4,$5,$6)",
        [
          randomUUID(),
          row.organization_id,
          row.id,
          `worker:${row.id}`,
          { invoiceId: row.invoice_id, transactionHash: txHash },
          now,
        ],
      );
      await client.query(
        "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'funding_intent',$2,'stellar.funding.reconciled.v1',$3,$4)",
        [
          randomUUID(),
          row.id,
          {
            intentId: row.id,
            invoiceId: row.invoice_id,
            transactionHash: txHash,
          },
          now,
        ],
      );
      await client.query("COMMIT");
      return { processed: true, intentId: row.id, state: "reconciled" };
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  }

  private contextSql() {
    return `SELECT i.id invoice_id,i.invoice_number,i.state invoice_state,i.version invoice_version,i.execution_mode,i.organization_id seller_organization_id,seller.display_name seller_label,i.invoice_amount::text,i.asset_code,i.asset_contract,i.asset_decimals,COALESCE(i.document_hash,(SELECT d.commitment FROM evidence.documents d WHERE d.evidence_set_id=i.selected_evidence_set_id AND d.category='invoice_pdf' AND d.status='ready' LIMIT 1)) document_hash,i.metadata_hash,i.due_at,o.id offer_id,o.version offer_version,o.advance_amount::text,o.funder_repayment_amount::text,o.platform_fee_amount::text,o.seller_residual_amount::text,o.expires_at offer_expires_at,o.terms_commitment offer_commitment,fw.id funder_wallet_id,fw.public_address funder_address,sw.id seller_wallet_id,sw.public_address seller_address FROM invoice.invoices i JOIN platform.organizations seller ON seller.id=i.organization_id JOIN finance.financing_offers o ON o.invoice_id=i.id AND o.funder_organization_id=$1 AND o.state='accepted' LEFT JOIN stellar.invoice_contracts execution_contract ON execution_contract.invoice_id=i.id AND execution_contract.execution_mode='soroban' JOIN platform.wallet_bindings fw ON fw.organization_id=$1 AND fw.network=COALESCE(execution_contract.network,'testnet') AND fw.status='active' JOIN platform.wallet_bindings sw ON sw.organization_id=i.organization_id AND sw.network=COALESCE(execution_contract.network,'testnet') AND sw.status='active' WHERE i.id=$2`;
  }
  private async persistReadiness(
    client: PoolClient,
    row: FundingRow,
    funderOrganizationId: string,
    ledger: number,
    now: Date,
  ) {
    const values = [
      [funderOrganizationId, row.funder_wallet_id, row.advance_amount],
      [row.seller_organization_id, row.seller_wallet_id, "0"],
    ];
    for (const [organizationId, walletId, balance] of values)
      await client.query(
        "INSERT INTO stellar.wallet_readiness(organization_id,wallet_binding_id,asset_contract,network,state,account_exists,network_matches,trustline_ready,issuer_authorized,fee_ready,spendable_balance,observed_ledger,observed_at) VALUES($1,$2,$3,'testnet','ready',true,true,true,true,true,$4,$5,$6) ON CONFLICT(organization_id,wallet_binding_id,asset_contract,network) DO UPDATE SET state='ready',account_exists=true,network_matches=true,trustline_ready=true,issuer_authorized=true,fee_ready=true,spendable_balance=EXCLUDED.spendable_balance,observed_ledger=EXCLUDED.observed_ledger,observed_at=EXCLUDED.observed_at,blocker_codes='{}'",
        [organizationId, walletId, row.asset_contract, balance, ledger, now],
      );
  }
  private async reserve(
    client: PoolClient,
    organizationId: string,
    key: string,
    hash: Buffer,
  ): Promise<FundingCommandResult | null> {
    const inserted = await client.query(
      "INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key",
      [organizationId, key, hash],
    );
    if (inserted.rowCount) return null;
    const existing = await client.query<{
      request_hash: Buffer;
      status: string;
      response_body: FundingCommandResult;
    }>(
      "SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",
      [organizationId, key],
    );
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(hash))
      throw new FundingError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body)
      throw new FundingError("IDEMPOTENCY_IN_PROGRESS");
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
      intent: { id: string; state: string; version: number; route: string };
      invoice: { id: string; state: string; version: number };
    },
  ): Promise<FundingCommandResult> {
    const auditEventId = randomUUID();
    await client.query(
      "INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'funding_intent',$5,$6,$7,$8)",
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
      "INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'funding_intent',$2,$3,$4,$5)",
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
      intent: input.intent,
      invoice: input.invoice,
      auditEventId,
    };
  }
}
