export type RuntimeConfig = Readonly<{
  service: "blockslips-api";
  version: string;
  environment: "development" | "test" | "production";
  deliveryProfile: "sandbox_testnet";
  network: "local" | "testnet";
  host: string;
  port: number;
  databaseUrl: string;
  cursorSigningSecret: string;
  complianceProviderUrl: string;
  webhookSinkUrl: string;
  stellar: {
    rpcUrl: string;
    networkPassphrase: string;
    invoiceFactoryAddress?: string;
    invoiceWasmHash?: string;
    platformTreasuryAddress?: string;
    servicerAddress?: string;
    signedEnvelopeEncryptionSecret: string;
  };
  objectStorage: {
    endpoint: string;
    publicEndpoint?: string;
    region: string;
    accessKeyId: string;
    secretAccessKey: string;
    bucket: string;
  };
}>;

function parseEnvironment(value: string | undefined): RuntimeConfig["environment"] {
  if (value === "production" || value === "test") return value;
  return "development";
}

function parsePort(value: string | undefined): number {
  const port = Number.parseInt(value ?? "4000", 10);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error("PORT must be an integer between 1 and 65535");
  return port;
}

export function loadRuntimeConfig(environment: NodeJS.ProcessEnv = process.env): RuntimeConfig {
  const profile = environment.DELIVERY_PROFILE ?? "sandbox_testnet";
  if (profile !== "sandbox_testnet") {
    throw new Error("Blockslips production_mainnet is disabled until documented production gates are approved");
  }
  const network = environment.STELLAR_NETWORK ?? "local";
  if (network !== "local" && network !== "testnet") throw new Error("STELLAR_NETWORK must be local or testnet in sandbox_testnet");
  return Object.freeze({
    service: "blockslips-api",
    version: "0.1.0",
    environment: parseEnvironment(environment.NODE_ENV),
    deliveryProfile: "sandbox_testnet",
    network,
    host: environment.HOST ?? "0.0.0.0",
    port: parsePort(environment.PORT),
    databaseUrl: environment.DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips",
    cursorSigningSecret: environment.CURSOR_SIGNING_SECRET ?? "sandbox-only-cursor-signing-secret",
    complianceProviderUrl: environment.COMPLIANCE_PROVIDER_URL ?? "http://127.0.0.1:4100",
    webhookSinkUrl: environment.SANDBOX_WEBHOOK_SINK_URL ?? "http://127.0.0.1:4300/events",
    stellar: {
      rpcUrl: environment.STELLAR_RPC_URL ?? "http://127.0.0.1:8000/rpc",
      networkPassphrase: environment.STELLAR_NETWORK_PASSPHRASE ?? (network === "testnet" ? "Test SDF Network ; September 2015" : "Standalone Network ; February 2017"),
      ...(environment.STELLAR_INVOICE_FACTORY_ADDRESS ? { invoiceFactoryAddress: environment.STELLAR_INVOICE_FACTORY_ADDRESS } : {}),
      ...(environment.STELLAR_INVOICE_WASM_HASH ? { invoiceWasmHash: environment.STELLAR_INVOICE_WASM_HASH } : {}),
      ...(environment.STELLAR_PLATFORM_TREASURY_ADDRESS ? { platformTreasuryAddress: environment.STELLAR_PLATFORM_TREASURY_ADDRESS } : {}),
      ...(environment.STELLAR_SERVICER_ADDRESS ? { servicerAddress: environment.STELLAR_SERVICER_ADDRESS } : {}),
      signedEnvelopeEncryptionSecret: environment.STELLAR_SIGNED_ENVELOPE_ENCRYPTION_SECRET ?? "sandbox-only-chain-envelope-secret",
    },
    objectStorage: {
      endpoint: environment.S3_ENDPOINT ?? "http://127.0.0.1:59000",
      ...(environment.S3_PUBLIC_ENDPOINT
        ? { publicEndpoint: environment.S3_PUBLIC_ENDPOINT }
        : {}),
      region: environment.S3_REGION ?? "us-east-1",
      accessKeyId: environment.S3_ACCESS_KEY_ID ?? "blockslips",
      secretAccessKey: environment.S3_SECRET_ACCESS_KEY ?? "blockslips_local_secret",
      bucket: environment.S3_QUARANTINE_BUCKET ?? "quarantine",
    },
  });
}
