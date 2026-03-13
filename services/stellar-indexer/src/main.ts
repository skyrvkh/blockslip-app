import { setTimeout as delay } from "node:timers/promises";
import { createLogger, observeOperation } from "@blockslips/logging";
import { Pool } from "pg";
import { indexerErrorCode } from "./diagnostics.js";
import { processStellarIndexer } from "./processor.js";

const logger=createLogger({service:"blockslips-stellar-indexer",environment:"development",deliveryProfile:"sandbox_testnet",version:"0.1.0"});
const pool=new Pool({connectionString:process.env.DATABASE_URL??"postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips"});
const settings={network:(process.env.STELLAR_NETWORK??"local") as "local"|"testnet",rpcUrl:process.env.STELLAR_RPC_URL??"http://127.0.0.1:8000",...(process.env.STELLAR_INVOICE_FACTORY_ADDRESS?{factoryAddress:process.env.STELLAR_INVOICE_FACTORY_ADDRESS}:{}),contractVersion:"invoice-v1"};
let stopping=false; for(const signal of ["SIGTERM","SIGINT"]as const)process.on(signal,()=>{stopping=true;});
async function tick(){try{const result=await observeOperation("blockslips-stellar-indexer","stellar.indexer.tick",()=>processStellarIndexer(pool,settings));if(result.events||result.confirmed||result.expired)logger.info({network:settings.network,...result},"stellar indexer checkpoint");}catch(error){logger.error({errorCode:indexerErrorCode(error)},"stellar indexer failed; cursor retained for replay");}}
if(process.argv.includes("--once"))await tick();else while(!stopping){await tick();await delay(2_000);} await pool.end();
