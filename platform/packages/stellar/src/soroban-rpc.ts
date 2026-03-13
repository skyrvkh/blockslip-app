import { Address, Contract, TransactionBuilder, nativeToScVal, rpc, xdr } from "@stellar/stellar-sdk";

export type NetworkName = "local" | "testnet";
export type InvoiceTermsArgument = Readonly<{
  invoiceId: string;
  seller: string;
  verifier: string;
  servicer: string;
  platformTreasury: string;
  buyerPayer: string;
  asset: string;
  buyerCommitment: string;
  documentCommitment: string;
  metadataCommitment: string;
  invoiceAmount: string;
  dueTimestamp: string;
  termsVersion: number;
}>;
export type OfferTermsArgument = Readonly<{
  funder: string;
  advancePrincipal: string;
  financingCharge: string;
  platformFee: string;
  expiresAt: string;
  legalTermsCommitment: string;
}>;
export type SorobanArgument =
  | Readonly<{ kind: "bytes32"; value: string }>
  | Readonly<{ kind: "i128"; value: string }>
  | Readonly<{ kind: "invoice_terms"; value: InvoiceTermsArgument }>
  | Readonly<{ kind: "offer_terms"; value: OfferTermsArgument }>;
export type SorobanInvocation = Readonly<{
  sourceAddress: string;
  contractAddress: string;
  method: "create_and_submit" | "verify" | "reject" | "make_offer" | "accept_offer" | "fund_and_advance" | "repay_and_distribute";
  arguments: readonly SorobanArgument[];
}>;
export type PreparedTransaction = Readonly<{
  unsignedXdr: string;
  envelopeHash: string;
  simulationLedger: number;
  validUntilLedger: number;
}>;

export class SorobanRpcError extends Error {
  public constructor(public readonly code: "SIMULATION_FAILED" | "RESTORE_REQUIRED" | "SUBMISSION_FAILED" | "ENVELOPE_MISMATCH", message: string) {
    super(message);
  }
}

export class SorobanRpcClient {
  private readonly server: rpc.Server;
  public constructor(private readonly options: Readonly<{ rpcUrl: string; networkPassphrase: string; timeoutSeconds?: number }>) {
    this.server = new rpc.Server(options.rpcUrl, { allowHttp: options.rpcUrl.startsWith("http://") });
  }

  public async prepare(invocation: SorobanInvocation): Promise<PreparedTransaction> {
    const source = await this.server.getAccount(invocation.sourceAddress);
    const transaction = new TransactionBuilder(source, { fee: "100", networkPassphrase: this.options.networkPassphrase })
      .addOperation(new Contract(invocation.contractAddress).call(invocation.method, ...invocation.arguments.map(toScVal)))
      .setTimeout(this.options.timeoutSeconds ?? 300)
      .build();
    const simulation = await this.server.simulateTransaction(transaction);
    if (rpc.Api.isSimulationRestore(simulation)) throw new SorobanRpcError("RESTORE_REQUIRED", "The contract must be restored before this transaction can be signed.");
    if (!rpc.Api.isSimulationSuccess(simulation)) throw new SorobanRpcError("SIMULATION_FAILED", simulation.error);
    const assembled = rpc.assembleTransaction(transaction, simulation).build();
    const latest = await this.server.getLatestLedger();
    return {
      unsignedXdr: assembled.toXDR(),
      envelopeHash: assembled.hash().toString("hex"),
      simulationLedger: simulation.latestLedger,
      validUntilLedger: latest.sequence + 120,
    };
  }

  public async submitExact(input: Readonly<{ signedXdr: string; expectedEnvelopeHash: string }>): Promise<Readonly<{ transactionHash: string; state: "submitted" | "rejected" | "unknown" }>> {
    const transaction = TransactionBuilder.fromXDR(input.signedXdr, this.options.networkPassphrase);
    if (transaction.hash().toString("hex") !== input.expectedEnvelopeHash) {
      throw new SorobanRpcError("ENVELOPE_MISMATCH", "The signed transaction does not match the prepared transaction.");
    }
    const submitted = await this.server.sendTransaction(transaction);
    if (submitted.status === "PENDING" || submitted.status === "DUPLICATE") return { transactionHash: submitted.hash, state: "submitted" };
    if (submitted.status === "TRY_AGAIN_LATER") return { transactionHash: submitted.hash, state: "unknown" };
    throw new SorobanRpcError("SUBMISSION_FAILED", "Soroban RPC rejected the signed transaction.");
  }

  public async transactionStatus(transactionHash: string): Promise<Readonly<{ state: "confirmed" | "rejected" | "unknown"; ledger: number | null }>> {
    const result = await this.server.getTransaction(transactionHash);
    if (result.status === rpc.Api.GetTransactionStatus.SUCCESS) return { state: "confirmed", ledger: result.ledger };
    if (result.status === rpc.Api.GetTransactionStatus.FAILED) return { state: "rejected", ledger: result.ledger };
    return { state: "unknown", ledger: null };
  }
}

function bytes32(value: string): xdr.ScVal {
  if (!/^[a-f0-9]{64}$/i.test(value)) throw new TypeError("bytes32 values must be 32-byte hexadecimal strings");
  return nativeToScVal(Buffer.from(value, "hex"), { type: "bytes" });
}

function address(value: string): xdr.ScVal { return new Address(value).toScVal(); }
function i128(value: string): xdr.ScVal { return nativeToScVal(BigInt(value), { type: "i128" }); }
function u64(value: string): xdr.ScVal { return nativeToScVal(BigInt(value), { type: "u64" }); }
function u32(value: number): xdr.ScVal { return nativeToScVal(value, { type: "u32" }); }
/**
 * Soroban `#[contracttype]` Rust structs use a symbol-keyed ScVal map. Do not
 * replace this with positional vectors: a vector can look plausible in an XDR
 * inspection but the deployed WASM will reject it before the method runs.
 */
function contractStruct(fields: Record<string, xdr.ScVal>): xdr.ScVal {
  const type = Object.fromEntries(Object.keys(fields).map((key) => [key, ["symbol", null] as const]));
  return nativeToScVal(fields, { type });
}

export function toScVal(argument: SorobanArgument): xdr.ScVal {
  if (argument.kind === "bytes32") return bytes32(argument.value);
  if (argument.kind === "i128") return i128(argument.value);
  if (argument.kind === "offer_terms") {
    const value = argument.value;
    return contractStruct({
      funder: address(value.funder),
      advance_principal: i128(value.advancePrincipal),
      financing_charge: i128(value.financingCharge),
      platform_fee: i128(value.platformFee),
      expires_at: u64(value.expiresAt),
      legal_terms_commitment: bytes32(value.legalTermsCommitment),
    });
  }
  const value = argument.value;
  return contractStruct({
    invoice_id: bytes32(value.invoiceId),
    seller: address(value.seller),
    verifier: address(value.verifier),
    servicer: address(value.servicer),
    platform_treasury: address(value.platformTreasury),
    buyer_payer: address(value.buyerPayer),
    asset: address(value.asset),
    buyer_commitment: bytes32(value.buyerCommitment),
    document_commitment: bytes32(value.documentCommitment),
    metadata_commitment: bytes32(value.metadataCommitment),
    invoice_amount: i128(value.invoiceAmount),
    due_timestamp: u64(value.dueTimestamp),
    terms_version: u32(value.termsVersion),
  });
}
