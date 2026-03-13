import { randomUUID } from "node:crypto";
import type { Pool } from "pg";

export type ChainIntentAction = "create_and_submit" | "verify" | "reject" | "make_offer" | "accept_offer" | "fund_and_advance" | "repay";
export type ChainIntentState = "prepared" | "signed" | "submitted" | "confirmed" | "indexed" | "expired" | "rejected" | "unknown";
export class ChainIntentError extends Error {
  public constructor(public readonly code: "NOT_FOUND" | "IDEMPOTENCY_KEY_REUSE" | "STATE_CONFLICT" | "INTENT_EXPIRED") { super(code); }
}

type StoredIntent = {
  id: string; organization_id: string; actor_user_id: string; actor_wallet_binding_id: string; invoice_id: string;
  invoice_contract_id: string | null; offer_id: string | null; action: ChainIntentAction; network: "local" | "testnet"; contract_address: string;
  input_commitment: Buffer; unsigned_envelope_hash: Buffer; unsigned_xdr: string; simulation_ledger: string; valid_until_ledger: string;
  state: ChainIntentState; idempotency_key: string; transaction_hash: string | null; failure_code: string | null; attempts: number;
  signed_at: Date | null; submitted_at: Date | null; confirmed_at: Date | null; indexed_at: Date | null; expires_at: Date; created_at: Date; updated_at: Date;
};

export type ChainIntentView = ReturnType<typeof ChainIntentRepository.toView>;

export class ChainIntentRepository {
  public constructor(private readonly pool: Pool) {}

  public async create(input: Readonly<{
    organizationId: string; actorUserId: string; actorWalletBindingId: string; invoiceId: string; invoiceContractId?: string; offerId?: string;
    action: ChainIntentAction; network: "local" | "testnet"; contractAddress: string; inputCommitment: Buffer; envelopeHash: Buffer; unsignedXdr: string;
    simulationLedger: number; validUntilLedger: number; expiresAt: Date; idempotencyKey: string;
  }>): Promise<{ replayed: boolean; intent: ChainIntentView }> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const existing = await client.query<StoredIntent>("SELECT * FROM stellar.chain_intents WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE", [input.organizationId, input.idempotencyKey]);
      if (existing.rowCount) {
        const item = existing.rows[0]!;
        if (!item.input_commitment.equals(input.inputCommitment)) throw new ChainIntentError("IDEMPOTENCY_KEY_REUSE");
        await client.query("COMMIT");
        return { replayed: true, intent: ChainIntentRepository.toView(item) };
      }
      const id = randomUUID();
      const inserted = await client.query<StoredIntent>(
        `INSERT INTO stellar.chain_intents(id,organization_id,actor_user_id,actor_wallet_binding_id,invoice_id,invoice_contract_id,offer_id,action,network,contract_address,input_commitment,unsigned_envelope_hash,unsigned_xdr,simulation_ledger,valid_until_ledger,state,idempotency_key,expires_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,'prepared',$16,$17) RETURNING *`,
        [id,input.organizationId,input.actorUserId,input.actorWalletBindingId,input.invoiceId,input.invoiceContractId??null,input.offerId??null,input.action,input.network,input.contractAddress,input.inputCommitment,input.envelopeHash,input.unsignedXdr,input.simulationLedger,input.validUntilLedger,input.idempotencyKey,input.expiresAt],
      );
      await client.query("COMMIT");
      return { replayed: false, intent: ChainIntentRepository.toView(inserted.rows[0]!) };
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  public async ensureSorobanInvoiceContract(input: Readonly<{ organizationId: string; invoiceId: string; network: "local" | "testnet"; wasmHash: Buffer; termsCommitment: Buffer; factoryContractAddress: string; deploymentSalt: Buffer; contractVersion: string }>): Promise<Readonly<{ id: string; contractAddress: string | null; state: string }>> {
    const client=await this.pool.connect();
    try {
      await client.query("BEGIN");
      const invoice=await client.query<{execution_mode:"deterministic_legacy"|"soroban";state:string}>("SELECT execution_mode,state FROM invoice.invoices WHERE id=$1 AND organization_id=$2 FOR UPDATE",[input.invoiceId,input.organizationId]);
      const current=invoice.rows[0];
      if(!current||current.state!=="ready_to_submit")throw new ChainIntentError("STATE_CONFLICT");
      const existing=await client.query<{id:string;contract_address:string|null;state:string;execution_mode:"deterministic_legacy"|"soroban"}>("SELECT id,contract_address,state,execution_mode FROM stellar.invoice_contracts WHERE invoice_id=$1 FOR UPDATE",[input.invoiceId]);
      if(existing.rowCount){
        const row=existing.rows[0]!;
        if(row.execution_mode!=="soroban")throw new ChainIntentError("STATE_CONFLICT");
        await client.query("COMMIT");
        return {id:row.id,contractAddress:row.contract_address,state:row.state};
      }
      await client.query("UPDATE invoice.invoices SET execution_mode='soroban',updated_at=clock_timestamp() WHERE id=$1",[input.invoiceId]);
      const id=randomUUID();
      const created=await client.query<{id:string;contract_address:string|null;state:string}>(
        `INSERT INTO stellar.invoice_contracts(id,organization_id,invoice_id,network,wasm_hash,terms_commitment,state,execution_mode,factory_contract_address,deployment_salt,contract_version)
         VALUES($1,$2,$3,$4,$5,$6,'planned','soroban',$7,$8,$9) RETURNING id,contract_address,state`,
        [id,input.organizationId,input.invoiceId,input.network,input.wasmHash,input.termsCommitment,input.factoryContractAddress,input.deploymentSalt,input.contractVersion],
      );
      await client.query("COMMIT");
      const row=created.rows[0]!; return {id:row.id,contractAddress:row.contract_address,state:row.state};
    } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  public async invoiceContract(invoiceId: string): Promise<Readonly<{ id: string; contractAddress: string | null; state: string; executionMode: "deterministic_legacy" | "soroban" }> | null> {
    const result=await this.pool.query<{id:string;contract_address:string|null;state:string;execution_mode:"deterministic_legacy"|"soroban"}>("SELECT id,contract_address,state,execution_mode FROM stellar.invoice_contracts WHERE invoice_id=$1",[invoiceId]);
    const row=result.rows[0]; return row?{id:row.id,contractAddress:row.contract_address,state:row.state,executionMode:row.execution_mode}:null;
  }

  public async get(organizationId: string, intentId: string): Promise<ChainIntentView | null> {
    const result = await this.pool.query<StoredIntent>("SELECT * FROM stellar.chain_intents WHERE organization_id=$1 AND id=$2", [organizationId,intentId]);
    return result.rows[0] ? ChainIntentRepository.toView(result.rows[0]) : null;
  }

  public async storeSigned(input: Readonly<{ organizationId: string; intentId: string; expectedVersion?: never; ciphertext: Buffer; iv: Buffer; authTag: Buffer }>): Promise<ChainIntentView> {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const result = await client.query<StoredIntent>("SELECT * FROM stellar.chain_intents WHERE organization_id=$1 AND id=$2 FOR UPDATE", [input.organizationId,input.intentId]);
      const intent=result.rows[0]; if(!intent) throw new ChainIntentError("NOT_FOUND");
      if(intent.expires_at<=new Date()) throw new ChainIntentError("INTENT_EXPIRED");
      if(intent.state!=="prepared"&&intent.state!=="unknown") throw new ChainIntentError("STATE_CONFLICT");
      await client.query("INSERT INTO stellar.intent_signed_envelopes(intent_id,ciphertext,iv,auth_tag,expires_at) VALUES($1,$2,$3,$4,$5) ON CONFLICT(intent_id) DO UPDATE SET ciphertext=EXCLUDED.ciphertext,iv=EXCLUDED.iv,auth_tag=EXCLUDED.auth_tag,expires_at=EXCLUDED.expires_at", [intent.id,input.ciphertext,input.iv,input.authTag,intent.expires_at]);
      const updated=await client.query<StoredIntent>("UPDATE stellar.chain_intents SET state='signed',signed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 RETURNING *",[intent.id]);
      await client.query("COMMIT"); return ChainIntentRepository.toView(updated.rows[0]!);
    } catch(error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  public async markSubmission(input: Readonly<{ intentId: string; transactionHash: string; state: "submitted" | "unknown" }>): Promise<void> {
    await this.pool.query("UPDATE stellar.chain_intents SET state=$2,transaction_hash=$3,submitted_at=clock_timestamp(),attempts=attempts+1,updated_at=clock_timestamp() WHERE id=$1 AND state IN ('signed','unknown')", [input.intentId,input.state,input.transactionHash]);
  }

  public async markRejected(intentId: string, code: string): Promise<void> {
    await this.pool.query("UPDATE stellar.chain_intents SET state='rejected',failure_code=$2,attempts=attempts+1,updated_at=clock_timestamp() WHERE id=$1 AND state NOT IN ('indexed','rejected')", [intentId,code]);
  }

  public async markConfirmed(intentId: string): Promise<void> {
    await this.pool.query("UPDATE stellar.chain_intents SET state='confirmed',confirmed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND state IN ('submitted','unknown')", [intentId]);
  }

  public async markIndexed(intentId: string): Promise<void> {
    await this.pool.query("UPDATE stellar.chain_intents SET state='indexed',indexed_at=clock_timestamp(),updated_at=clock_timestamp() WHERE id=$1 AND state='confirmed'", [intentId]);
    await this.pool.query("DELETE FROM stellar.intent_signed_envelopes WHERE intent_id=$1", [intentId]);
  }

  public async pending(network: "local" | "testnet", limit = 50): Promise<Array<ChainIntentView>> {
    const result=await this.pool.query<StoredIntent>("SELECT * FROM stellar.chain_intents WHERE network=$1 AND state IN ('submitted','unknown') ORDER BY updated_at,id LIMIT $2",[network,limit]);
    return result.rows.map(ChainIntentRepository.toView);
  }

  public async expire(): Promise<number> {
    const result=await this.pool.query("UPDATE stellar.chain_intents SET state='expired',updated_at=clock_timestamp() WHERE state IN ('prepared','signed','unknown') AND expires_at<=clock_timestamp()");
    await this.pool.query("DELETE FROM stellar.intent_signed_envelopes WHERE expires_at<=clock_timestamp()");
    return result.rowCount ?? 0;
  }

  public async walletReadiness(organizationId: string, network: "local" | "testnet") {
    const result=await this.pool.query<{wallet_binding_id:string;public_address:string;wallet_status:string;asset_contract:string|null;asset_status:string|null}>(
      `SELECT w.id wallet_binding_id,w.public_address,w.status wallet_status,a.sac_contract_address asset_contract,a.status asset_status
       FROM platform.wallet_bindings w LEFT JOIN stellar.network_assets a ON a.network=w.network
       WHERE w.organization_id=$1 AND w.network=$2`,[organizationId,network]);
    const row=result.rows[0]; if(!row) return {state:"blocked" as const,checks:[{code:"wallet_binding",status:"block" as const,label:"No active wallet is bound for this network."}],walletAddress:null,assetContract:null};
    const checks=[
      {code:"wallet_binding",status:row.wallet_status==="active"?"pass" as const:"block" as const,label:"Wallet binding is active"},
      {code:"test_asset",status:row.asset_status==="ready"?"pass" as const:"block" as const,label:"BUSDCT test asset is configured"},
    ];
    return {state:checks.every((check)=>check.status==="pass")?"ready" as const:"blocked" as const,checks,walletAddress:row.public_address,assetContract:row.asset_contract};
  }

  public static toView(row: StoredIntent) {
    return {id:row.id,invoiceId:row.invoice_id,invoiceContractId:row.invoice_contract_id,offerId:row.offer_id,action:row.action,network:row.network,contractAddress:row.contract_address,state:row.state,envelopeHash:row.unsigned_envelope_hash.toString("hex"),unsignedXdr:row.unsigned_xdr,simulationLedger:row.simulation_ledger,validUntilLedger:row.valid_until_ledger,transactionHash:row.transaction_hash,failureCode:row.failure_code,attempts:row.attempts,expiresAt:row.expires_at.toISOString(),signedAt:row.signed_at?.toISOString()??null,submittedAt:row.submitted_at?.toISOString()??null,confirmedAt:row.confirmed_at?.toISOString()??null,indexedAt:row.indexed_at?.toISOString()??null,updatedAt:row.updated_at.toISOString()};
  }
}
