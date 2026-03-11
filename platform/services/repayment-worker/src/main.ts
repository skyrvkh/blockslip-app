import { setTimeout as delay } from "node:timers/promises";
import { RepaymentRepository } from "@blockslips/database";
import { createLogger, observeOperation } from "@blockslips/logging";
import { Pool } from "pg";
import { processServicing } from "./processor.js";
const logger = createLogger({
  service: "blockslips-repayment-worker",
  environment: "development",
  deliveryProfile: "sandbox_testnet",
  version: "0.1.0",
});
const pool = new Pool({
  connectionString:
    process.env.DATABASE_URL ??
    "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips",
  max: 4,
});
const repository = new RepaymentRepository(pool);
let stopping = false;
process.on("SIGTERM", () => {
  stopping = true;
});
process.on("SIGINT", () => {
  stopping = true;
});
const once = process.argv.includes("--once");
async function tick() {
  try {
    const result = await observeOperation("blockslips-repayment-worker","worker.repayment.tick",()=>processServicing(repository));
    if (result.repayment.processed)
      logger.info(
        {
          repaymentId: result.repayment.repaymentId,
          state: result.repayment.state,
        },
        "repayment processed",
      );
    if (result.pastDue.transitioned)
      logger.info(
        { transitioned: result.pastDue.transitioned },
        "past-due invoices transitioned",
      );
  } catch (error) {
    logger.error(
      { errorCode: error instanceof Error ? error.name : "UNKNOWN" },
      "repayment servicing failed",
    );
  }
}
if (once) await tick();
else
  while (!stopping) {
    await tick();
    await delay(2_000);
  }
await pool.end();
