import { setTimeout as delay } from "node:timers/promises";
import { FundingRepository } from "@blockslips/database";
import { createLogger, observeOperation } from "@blockslips/logging";
import { Pool } from "pg";
import { processFunding } from "./processor.js";
const logger = createLogger({
  service: "blockslips-funding-worker",
  environment: "development",
  deliveryProfile: "sandbox_testnet",
  version: "0.1.0",
});
const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips",
});
const repository = new FundingRepository(pool);
const runOnce = process.argv.includes("--once");
let stopping = false;
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
async function tick() {
  try {
    const result = await observeOperation("blockslips-funding-worker","worker.funding.tick",()=>processFunding(repository));
    if (result.processed)
      logger.info(
        { intentId: result.intentId, state: result.state },
        "funding intent processed",
      );
  } catch (error) {
    logger.error(
      { errorCode: error instanceof Error ? error.name : "UNKNOWN" },
      "funding processing failed",
    );
  }
}
if (runOnce) await tick();
else
  while (!stopping) {
    await tick();
    await delay(2_000);
  }
await pool.end();
