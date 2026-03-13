import { createHash, randomBytes } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Asset, Horizon, Operation, rpc, scValToNative, TransactionBuilder } from "@stellar/stellar-sdk";
import { describe, expect, it } from "vitest";
import { SorobanRpcClient } from "./soroban-rpc.js";
import { createLocalTestSigner } from "./test-signer.js";

type Identity = "issuer" | "seller" | "funder" | "buyer" | "verifier" | "treasury" | "servicer";
type LocalState = {
  identities: Record<Identity, string>;
  deployment?: { factoryAddress: string; sacAddress: string; invoiceWasmHash: string; factoryWasmHash: string };
};

const statePath = process.env.BLOCKSLIPS_CHAIN_E2E_STATE_PATH;
const rpcUrl = process.env.STELLAR_RPC_URL ?? "http://127.0.0.1:8000/rpc";
const horizonUrl = process.env.STELLAR_HORIZON_URL ?? "http://127.0.0.1:8000";
const networkPassphrase = process.env.STELLAR_NETWORK_PASSPHRASE ?? "Standalone Network ; February 2017";
const run = process.env.BLOCKSLIPS_RUN_CHAIN_E2E === "true";

const hash = (value: string) => createHash("sha256").update(value).digest("hex");
const sleep = (milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds));

function baseUnits(value: string): bigint {
  const [whole, fraction = ""] = value.split(".");
  return BigInt(whole) * 10_000_000n + BigInt(`${fraction}0000000`.slice(0, 7));
}

function decimal(base: bigint): string {
  const whole = base / 10_000_000n;
  const fraction = (base % 10_000_000n).toString().padStart(7, "0");
  return `${whole}.${fraction}`;
}

describe.runIf(run && statePath)("local Soroban invoice lifecycle", () => {
  it("executes the canonical 1,000 / 800 / 900 / 20 / 80 BUSDCT waterfall", async () => {
    const state = JSON.parse(await readFile(statePath!, "utf8")) as LocalState;
    expect(state.deployment).toBeDefined();
    const deployment = state.deployment!;
    const signer = Object.fromEntries(
      Object.entries(state.identities).map(([name, secret]) => [name, createLocalTestSigner(secret, networkPassphrase)]),
    ) as Record<Identity, ReturnType<typeof createLocalTestSigner>>;
    const client = new SorobanRpcClient({ rpcUrl, networkPassphrase });
    const events = new rpc.Server(rpcUrl, { allowHttp: rpcUrl.startsWith("http://") });
    const horizon = new Horizon.Server(horizonUrl, { allowHttp: horizonUrl.startsWith("http://") });
    const asset = new Asset("BUSDCT", signer.issuer.publicAddress);

    const balance = async (identity: Identity): Promise<bigint> => {
      const account = await horizon.loadAccount(signer[identity].publicAddress);
      const entry = account.balances.find((candidate) => candidate.asset_code === "BUSDCT" && candidate.asset_issuer === signer.issuer.publicAddress);
      return baseUnits(entry?.balance ?? "0");
    };
    const ensureLiquidity = async (identity: Identity, required: bigint) => {
      const available = await balance(identity);
      if (available >= required) return;
      const issuerAccount = await horizon.loadAccount(signer.issuer.publicAddress);
      const unsigned = new TransactionBuilder(issuerAccount, { fee: "100", networkPassphrase })
        .addOperation(Operation.payment({ destination: signer[identity].publicAddress, asset, amount: decimal(required - available) }))
        .setTimeout(60)
        .build();
      const signed = TransactionBuilder.fromXDR(signer.issuer.signXdr(unsigned.toXDR()), networkPassphrase);
      await horizon.submitTransaction(signed);
    };
    const submit = async (name: string, identity: Identity, contractAddress: string, method: any, arguments_: any[]) => {
      const prepared = await client.prepare({ sourceAddress: signer[identity].publicAddress, contractAddress, method, arguments: arguments_ });
      const result = await client.submitExact({ signedXdr: signer[identity].signXdr(prepared.unsignedXdr), expectedEnvelopeHash: prepared.envelopeHash });
      for (let attempt = 0; attempt < 30; attempt += 1) {
        const status = await client.transactionStatus(result.transactionHash);
        if (status.state === "confirmed") return { ledger: status.ledger!, transactionHash: result.transactionHash };
        if (status.state === "rejected") throw new Error(`${name} was rejected on the local ledger`);
        await sleep(1_000);
      }
      throw new Error(`${name} confirmation timed out`);
    };
    const childAddress = async (ledger: number) => {
      for (let attempt = 0; attempt < 10; attempt += 1) {
        const response = await events.getEvents({ startLedger: ledger });
        const match = response.events.find((event) => event.contractId.toString() === deployment.factoryAddress
          && String(scValToNative(event.topic[0]!)) === "invoice_deployed_v1");
        if (match) {
          const address = scValToNative(match.topic[2]!);
          if (typeof address === "string" && /^C[A-Z0-9]{55}$/.test(address)) return address;
          throw new Error("Factory deployment event did not carry a child contract address");
        }
        await sleep(500);
      }
      throw new Error("Factory deployment event was not indexed by local RPC");
    };

    expect(asset.contractId(networkPassphrase)).toBe(deployment.sacAddress);
    await ensureLiquidity("funder", 8_000_000_000n);
    await ensureLiquidity("buyer", 10_000_000_000n);
    const sellerBefore = await balance("seller");
    const funderBefore = await balance("funder");
    const buyerBefore = await balance("buyer");
    const treasuryBefore = await balance("treasury");
    const now = Math.floor(Date.now() / 1_000);
    const invoiceId = randomBytes(32).toString("hex");
    const terms = {
      invoiceId,
      seller: signer.seller.publicAddress,
      verifier: signer.verifier.publicAddress,
      servicer: signer.servicer.publicAddress,
      platformTreasury: signer.treasury.publicAddress,
      buyerPayer: signer.buyer.publicAddress,
      asset: deployment.sacAddress,
      buyerCommitment: hash(`buyer:${invoiceId}`),
      documentCommitment: hash(`document:${invoiceId}`),
      metadataCommitment: hash(`metadata:${invoiceId}`),
      invoiceAmount: "10000000000",
      dueTimestamp: String(now + 172_800),
      termsVersion: 1,
    };

    const created = await submit("create_and_submit", "seller", deployment.factoryAddress, "create_and_submit", [
      { kind: "invoice_terms", value: terms }, { kind: "bytes32", value: hash(`attestation:${invoiceId}`) },
    ]);
    const invoiceContract = await childAddress(created.ledger);
    await submit("verify", "verifier", invoiceContract, "verify", [{ kind: "bytes32", value: hash(`review:${invoiceId}`) }]);
    await submit("make_offer", "funder", invoiceContract, "make_offer", [{
      kind: "offer_terms",
      value: {
        funder: signer.funder.publicAddress,
        advancePrincipal: "8000000000",
        financingCharge: "1000000000",
        platformFee: "200000000",
        expiresAt: String(now + 3_600),
        legalTermsCommitment: hash(`offer:${invoiceId}`),
      },
    }]);
    await submit("accept_offer", "seller", invoiceContract, "accept_offer", []);
    await submit("fund_and_advance", "funder", invoiceContract, "fund_and_advance", []);
    await submit("repay_and_distribute", "buyer", invoiceContract, "repay_and_distribute", [{ kind: "i128", value: "10000000000" }]);

    expect(await balance("seller")).toBe(sellerBefore + 8_800_000_000n);
    expect(await balance("funder")).toBe(funderBefore + 1_000_000_000n);
    expect(await balance("buyer")).toBe(buyerBefore - 10_000_000_000n);
    expect(await balance("treasury")).toBe(treasuryBefore + 200_000_000n);
  }, 120_000);
});
