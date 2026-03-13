import { setTimeout as delay } from "node:timers/promises";
import { LiquidityPoolRepository } from "@blockslips/database";
import { createLogger, observeOperation } from "@blockslips/logging";
import { Pool } from "pg";
import { processPoolQueues } from "./processor.js";

const environment = process.env.NODE_ENV === "production" || process.env.NODE_ENV === "test" ? process.env.NODE_ENV : "development";
const logger = createLogger({ service: "blockslips-pool-worker", environment, deliveryProfile: "sandbox_testnet", version: "0.1.0" });
const pool = new Pool({ connectionString: process.env.DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips", max: 4 });
const repository = new LiquidityPoolRepository(pool);
let stopping = false;
process.on("SIGTERM", () => { stopping = true; }); process.on("SIGINT", () => { stopping = true; });
const once = process.argv.includes("--once");
async function tick() {
  try {
    const result = await observeOperation("blockslips-pool-worker", "worker.pool.tick", () => processPoolQueues(repository));
    if (result.examined > 0) logger.info(result, "pool withdrawals processed");
  } catch (error) { logger.error({ errorCode: error instanceof Error ? error.name : "UNKNOWN" }, "pool queue processing failed"); }
}
if (once) await tick(); else while (!stopping) { await tick(); await delay(2_000); }
await pool.end();
