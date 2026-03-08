import { setTimeout as delay } from "node:timers/promises";
import { EvidenceRepository } from "@blockslips/database";
import { PrivateObjectStorage } from "@blockslips/documents";
import { createLogger } from "@blockslips/logging";
import { Pool } from "pg";
import { processNext } from "./processor.js";

const databaseUrl = process.env.DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const pool = new Pool({ connectionString: databaseUrl, max: 4 });
const objects = new PrivateObjectStorage({
  endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:59000",
  region: process.env.S3_REGION ?? "us-east-1",
  accessKeyId: process.env.S3_ACCESS_KEY_ID ?? "blockslips",
  secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? "blockslips_local_secret",
  bucket: process.env.S3_QUARANTINE_BUCKET ?? "quarantine",
});
const logger = createLogger({ service: "blockslips-document-worker", environment: "development", deliveryProfile: "sandbox_testnet", version: "0.1.0" });
const queue = new EvidenceRepository(pool);
let stopping = false;

process.on("SIGTERM", () => { stopping = true; });
process.on("SIGINT", () => { stopping = true; });

await objects.ensureBucket();
if (process.argv.includes("--run-once")) {
  await processNext(queue, objects, logger);
} else {
  while (!stopping) {
    if (!(await processNext(queue, objects, logger))) await delay(1_000);
  }
}
await pool.end();
