import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { Injectable, Inject } from "@nestjs/common";
import { ChainIntentError, ChainIntentRepository, type ChainIntentAction } from "@blockslips/database";
import { SorobanRpcClient, SorobanRpcError, type SorobanArgument, type SorobanInvocation } from "@blockslips/stellar";
import { DatabaseProvider } from "./database.provider.js";
import type { RuntimeConfig } from "./runtime-config.js";
import type { Pool } from "pg";

type InvoiceRow = { id:string; organization_id:string; state:string; version:number; invoice_amount:string; due_at:Date; buyer_hash:Buffer; document_hash:Buffer; metadata_hash:Buffer; seller_address:string; buyer_payer_address:string|null; verifier_address:string|null; sac_contract_address:string|null; asset_status:string|null; asset_code:string|null };
type OfferRow = { id:string; invoice_id:string; funder_organization_id:string; state:string; advance_amount:string; funder_repayment_amount:string; platform_fee_amount:string; expires_at:Date; terms_commitment:Buffer };
type WalletRow = { id:string; public_address:string };
type DeploymentRow = { factory_contract_address:string; invoice_wasm_hash:Buffer; platform_treasury_address:string; servicer_address:string };

export class ChainWorkflowError extends Error {
  public constructor(public readonly code: "CHAIN_NOT_CONFIGURED" | "INVOICE_NOT_FOUND" | "WALLET_NOT_READY" | "STATE_CONFLICT" | "VERSION_CONFLICT" | "OFFER_NOT_FOUND" | "COMMITMENT_REQUIRED" | "FULL_REPAYMENT_REQUIRED" | "CHAIN_OPERATION_UNAVAILABLE") { super(code); }
}

@Injectable()
export class ChainIntentService {
  private readonly intents: ChainIntentRepository;
  private readonly pool: Pool;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider, @Inject("RuntimeConfig") private readonly config: RuntimeConfig) {
    this.intents = new ChainIntentRepository(database.pool);
    this.pool = database.pool;
  }

  public async readiness(organizationId: string) { return { ...(await this.intents.walletReadiness(organizationId, this.config.network)), network:this.config.network, networkPassphrase:this.config.stellar.networkPassphrase }; }

  public async get(organizationId: string, intentId: string) {
    const intent=await this.intents.get(organizationId,intentId); if(!intent) throw new ChainIntentError("NOT_FOUND");
    const { unsignedXdr: _unsignedXdr, ...safe }=intent; return safe;
  }

  public async prepare(input: Readonly<{ organizationId:string; actorUserId:string; action:ChainIntentAction; invoiceId:string; offerId?:string; expectedInvoiceVersion:number; commitment?:string; requestedAmount?:string; idempotencyKey:string }>) {
    const deployment=await this.deployment();
    const factory=deployment?.factory_contract_address??this.config.stellar.invoiceFactoryAddress;
    const wasm=deployment?.invoice_wasm_hash.toString("hex")??this.config.stellar.invoiceWasmHash;
    const treasury=deployment?.platform_treasury_address??this.config.stellar.platformTreasuryAddress;
    const servicer=deployment?.servicer_address??this.config.stellar.servicerAddress;
    if(!factory||!wasm||!treasury||!servicer) throw new ChainWorkflowError("CHAIN_NOT_CONFIGURED");
    if(!/^[a-f0-9]{64}$/i.test(wasm)) throw new ChainWorkflowError("CHAIN_NOT_CONFIGURED");
    const invoice=await this.invoice(input.invoiceId);
    if(!invoice) throw new ChainWorkflowError("INVOICE_NOT_FOUND");
    if(invoice.version!==input.expectedInvoiceVersion) throw new ChainWorkflowError("VERSION_CONFLICT");
    const wallet=await this.wallet(input.organizationId);
    if(!wallet||!invoice.sac_contract_address||invoice.asset_status!=="ready") throw new ChainWorkflowError("WALLET_NOT_READY");
    const existingContract=input.action==="create_and_submit"?null:await this.intents.invoiceContract(input.invoiceId);
    const action=await this.actionInvocation(input,invoice,wallet,treasury,servicer,factory,existingContract?.executionMode==="soroban"?existingContract.contractAddress??undefined:undefined);
    const rpc=new SorobanRpcClient({rpcUrl:this.config.stellar.rpcUrl,networkPassphrase:this.config.stellar.networkPassphrase});
    const prepared=await rpc.prepare(action.invocation);
    const termsCommitment=createHash("sha256").update(JSON.stringify(action.canonicalInput)).digest();
    const invoiceContractId=await this.resolveInvoiceContract(input,invoice,termsCommitment,factory,wasm);
    const persisted=await this.intents.create({
      organizationId:input.organizationId,actorUserId:input.actorUserId,actorWalletBindingId:wallet.id,invoiceId:input.invoiceId,...(invoiceContractId?{invoiceContractId}:{}),...(input.offerId?{offerId:input.offerId}:{}),
      action:input.action,network:this.config.network,contractAddress:action.invocation.contractAddress,inputCommitment:termsCommitment,envelopeHash:Buffer.from(prepared.envelopeHash,"hex"),unsignedXdr:prepared.unsignedXdr,
      simulationLedger:prepared.simulationLedger,validUntilLedger:prepared.validUntilLedger,expiresAt:new Date(Date.now()+5*60_000),idempotencyKey:input.idempotencyKey,
    });
    return persisted;
  }

  public async submit(input: Readonly<{organizationId:string; intentId:string; signedXdr:string}>) {
    const intent=await this.intents.get(input.organizationId,input.intentId); if(!intent) throw new ChainIntentError("NOT_FOUND");
    if(intent.state!=="prepared"&&intent.state!=="unknown") throw new ChainIntentError("STATE_CONFLICT");
    const encrypted=this.encrypt(input.signedXdr);
    await this.intents.storeSigned({organizationId:input.organizationId,intentId:input.intentId,...encrypted});
    const rpc=new SorobanRpcClient({rpcUrl:this.config.stellar.rpcUrl,networkPassphrase:this.config.stellar.networkPassphrase});
    try {
      const result=await rpc.submitExact({signedXdr:input.signedXdr,expectedEnvelopeHash:intent.envelopeHash});
      if(result.state==="rejected") await this.intents.markRejected(intent.id,"SUBMISSION_REJECTED");
      else await this.intents.markSubmission({intentId:intent.id,transactionHash:result.transactionHash,state:result.state});
      return {intentId:intent.id,state:result.state,transactionHash:result.transactionHash,recovery:result.state==="unknown"?"The network outcome is being checked. Do not sign a new transaction yet.":"Awaiting indexed contract events."};
    } catch(error) {
      const code=error instanceof SorobanRpcError?error.code:"SUBMISSION_UNEXPECTED";
      await this.intents.markRejected(intent.id,code);
      throw error;
    }
  }

  private async invoice(id:string):Promise<InvoiceRow|null>{
    const result=await this.pool.query<InvoiceRow>(
      `SELECT i.id,i.organization_id,i.state,i.version,i.invoice_amount::text,i.due_at,i.buyer_hash,i.document_hash,i.metadata_hash,seller_wallet.public_address seller_address,buyer_wallet.public_address buyer_payer_address,verifier_wallet.public_address verifier_address,asset.sac_contract_address,asset.status asset_status,asset.asset_code
       FROM invoice.invoices i
       JOIN platform.wallet_bindings seller_wallet ON seller_wallet.organization_id=i.organization_id AND seller_wallet.network=$1 AND seller_wallet.status='active'
       JOIN platform.buyers buyer ON buyer.id=i.buyer_id AND buyer.organization_id=i.organization_id
       LEFT JOIN platform.wallet_bindings buyer_wallet ON buyer_wallet.organization_id=buyer.debtor_organization_id AND buyer_wallet.network=$1 AND buyer_wallet.status='active'
       LEFT JOIN LATERAL(SELECT w.public_address FROM platform.organization_memberships m JOIN platform.wallet_bindings w ON w.organization_id=m.organization_id AND w.network=$1 AND w.status='active' WHERE m.role='verifier' AND m.status='active' LIMIT 1) verifier_wallet ON true
       LEFT JOIN stellar.network_assets asset ON asset.network=$1 AND asset.status='ready'
       WHERE i.id=$2`,[this.config.network,id]);
    return result.rows[0]??null;
  }
  private async wallet(organizationId:string):Promise<WalletRow|null>{const result=await this.pool.query<WalletRow>("SELECT id,public_address FROM platform.wallet_bindings WHERE organization_id=$1 AND network=$2 AND status='active'",[organizationId,this.config.network]);return result.rows[0]??null;}
  private async deployment():Promise<DeploymentRow|null>{const result=await this.pool.query<DeploymentRow>("SELECT factory_contract_address,invoice_wasm_hash,platform_treasury_address,servicer_address FROM stellar.network_deployments WHERE network=$1",[this.config.network]);return result.rows[0]??null;}

  private async actionInvocation(input: Readonly<{organizationId:string;action:ChainIntentAction;invoiceId:string;offerId?:string;commitment?:string;requestedAmount?:string}>, invoice:InvoiceRow, wallet:WalletRow, treasury:string, servicer:string, factory:string, contractAddress?:string): Promise<Readonly<{ invocation:SorobanInvocation; canonicalInput:object }>> {
    const needCommitment=(purpose:string)=>{if(input.commitment){if(!/^[a-f0-9]{64}$/i.test(input.commitment))throw new ChainWorkflowError("COMMITMENT_REQUIRED");return input.commitment.toLowerCase();}return hashText(`blockslips:${purpose}:v1:${invoice.id}`);};
    const invoiceCommitment=hashText(`blockslips:invoice-id:v1:${invoice.id}`);
    if(input.action==="create_and_submit") {
      if(invoice.organization_id!==input.organizationId||invoice.state!=="ready_to_submit") throw new ChainWorkflowError("STATE_CONFLICT");
      if(!invoice.buyer_payer_address||!invoice.verifier_address) throw new ChainWorkflowError("WALLET_NOT_READY");
      const terms={invoiceId:invoiceCommitment,seller:invoice.seller_address,verifier:invoice.verifier_address,servicer,platformTreasury:treasury,buyerPayer:invoice.buyer_payer_address,asset:invoice.sac_contract_address!,buyerCommitment:invoice.buyer_hash.toString("hex"),documentCommitment:invoice.document_hash.toString("hex"),metadataCommitment:invoice.metadata_hash.toString("hex"),invoiceAmount:invoice.invoice_amount,dueTimestamp:Math.floor(invoice.due_at.getTime()/1000).toString(),termsVersion:1};
      const commitment=needCommitment("seller-attestation");
      return {invocation:{sourceAddress:wallet.public_address,contractAddress:factory,method:"create_and_submit",arguments:[{kind:"invoice_terms",value:terms},{kind:"bytes32",value:commitment}]},canonicalInput:{action:input.action,invoiceId:invoice.id,terms,commitment}};
    }
    if(invoice.organization_id===input.organizationId&&input.action==="verify") throw new ChainWorkflowError("STATE_CONFLICT");
    if(!contractAddress) throw new ChainWorkflowError("CHAIN_OPERATION_UNAVAILABLE");
    if(input.action==="verify"||input.action==="reject") {
      if(invoice.state!=="submitted") throw new ChainWorkflowError("STATE_CONFLICT");
      const commitment=needCommitment(input.action==="verify"?"verification-approval":"verification-rejection"); const method=input.action;
      return {invocation:{sourceAddress:wallet.public_address,contractAddress,method,arguments:[{kind:"bytes32",value:commitment}]},canonicalInput:{action:input.action,invoiceId:invoice.id,commitment}};
    }
    if(input.action==="make_offer") {
      const offer=await this.offer(input.offerId);
      if(!offer||offer.funder_organization_id!==input.organizationId||offer.state!=="active"||invoice.state!=="verified") throw new ChainWorkflowError("OFFER_NOT_FOUND");
      const financingCharge=(BigInt(offer.funder_repayment_amount)-BigInt(offer.advance_amount)).toString();
      const terms={funder:wallet.public_address,advancePrincipal:offer.advance_amount,financingCharge,platformFee:offer.platform_fee_amount,expiresAt:Math.floor(offer.expires_at.getTime()/1000).toString(),legalTermsCommitment:offer.terms_commitment.toString("hex")};
      return {invocation:{sourceAddress:wallet.public_address,contractAddress,method:"make_offer",arguments:[{kind:"offer_terms",value:terms}]},canonicalInput:{action:input.action,invoiceId:invoice.id,offerId:offer.id,terms}};
    }
    if(input.action==="accept_offer") {
      const offer=await this.offer(input.offerId);
      if(!offer||offer.invoice_id!==invoice.id||offer.state!=="active"||invoice.organization_id!==input.organizationId||invoice.state!=="offer_made") throw new ChainWorkflowError("STATE_CONFLICT");
      return {invocation:{sourceAddress:wallet.public_address,contractAddress,method:"accept_offer",arguments:[]},canonicalInput:{action:input.action,invoiceId:invoice.id,offerId:offer.id}};
    }
    if(input.action==="fund_and_advance") {
      const offer=await this.offer(input.offerId);
      if(!offer||offer.invoice_id!==invoice.id||offer.funder_organization_id!==input.organizationId||offer.state!=="accepted"||invoice.state!=="offer_accepted") throw new ChainWorkflowError("STATE_CONFLICT");
      return {invocation:{sourceAddress:wallet.public_address,contractAddress,method:"fund_and_advance",arguments:[]},canonicalInput:{action:input.action,invoiceId:invoice.id,offerId:offer.id}};
    }
    if(input.action==="repay") {
      if(!invoice.buyer_payer_address||wallet.public_address!==invoice.buyer_payer_address||invoice.state!=="advanced") throw new ChainWorkflowError("STATE_CONFLICT");
      if(input.requestedAmount!==invoice.invoice_amount) throw new ChainWorkflowError("FULL_REPAYMENT_REQUIRED");
      return {invocation:{sourceAddress:wallet.public_address,contractAddress,method:"repay_and_distribute",arguments:[{kind:"i128",value:input.requestedAmount}]},canonicalInput:{action:input.action,invoiceId:invoice.id,requestedAmount:input.requestedAmount}};
    }
    throw new ChainWorkflowError("CHAIN_OPERATION_UNAVAILABLE");
  }

  private async offer(id:string|undefined):Promise<OfferRow|null>{if(!id)return null;const result=await this.pool.query<OfferRow>("SELECT id,invoice_id,funder_organization_id,state,advance_amount::text,funder_repayment_amount::text,platform_fee_amount::text,expires_at,terms_commitment FROM finance.financing_offers WHERE id=$1",[id]);return result.rows[0]??null;}
  private async resolveInvoiceContract(input: Readonly<{action:ChainIntentAction;invoiceId:string;organizationId:string}>, invoice:InvoiceRow, termsCommitment:Buffer, factory:string, wasm:string):Promise<string|undefined>{
    if(input.action!=="create_and_submit") { const contract=await this.intents.invoiceContract(input.invoiceId); if(!contract||contract.executionMode!=="soroban"||!contract.contractAddress) throw new ChainWorkflowError("CHAIN_OPERATION_UNAVAILABLE"); return contract.id; }
    const contract=await this.intents.ensureSorobanInvoiceContract({organizationId:invoice.organization_id,invoiceId:input.invoiceId,network:this.config.network,wasmHash:Buffer.from(wasm,"hex"),termsCommitment,factoryContractAddress:factory,deploymentSalt:Buffer.from(hashText(`blockslips:invoice-id:v1:${input.invoiceId}`),"hex"),contractVersion:"invoice-v1"}); return contract.id;
  }
  private encrypt(value:string){const key=createHash("sha256").update(this.config.stellar.signedEnvelopeEncryptionSecret).digest(),iv=randomBytes(12),cipher=createCipheriv("aes-256-gcm",key,iv);const ciphertext=Buffer.concat([cipher.update(value,"utf8"),cipher.final()]);return{ciphertext,iv,authTag:cipher.getAuthTag()};}
}

function hashText(value:string){return createHash("sha256").update(value).digest("hex");}
