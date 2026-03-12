import { Keypair, TransactionBuilder } from "@stellar/stellar-sdk";

/**
 * Test-only signer for local integration fixtures. It is deliberately not
 * exported from the normal SDK entry point and must never be wired to HTTP.
 */
export function createLocalTestSigner(secret: string, networkPassphrase: string) {
  if (process.env.NODE_ENV !== "test" && process.env.BLOCKSLIPS_ALLOW_LOCAL_TEST_SIGNER !== "true") {
    throw new Error("The local test signer is disabled outside explicit test execution");
  }
  const keypair=Keypair.fromSecret(secret);
  return Object.freeze({
    publicAddress:keypair.publicKey(),
    signXdr(unsignedXdr:string) {
      const transaction=TransactionBuilder.fromXDR(unsignedXdr,networkPassphrase);
      transaction.sign(keypair);
      return transaction.toXDR();
    },
  });
}
