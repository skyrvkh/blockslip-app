import "reflect-metadata";
import { randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl=process.env.TEST_DATABASE_URL??"postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const operatorAuth=`Bearer sandbox:${sandboxIds.operationsUserId}`;
const approverAuth=`Bearer sandbox:${sandboxIds.operationsApproverUserId}`;

describe("financial reconciliation controls",()=>{
  let app:NestFastifyApplication;let pool:Pool;
  beforeAll(async()=>{await migrateDatabase(databaseUrl);await seedSandbox(databaseUrl);pool=new Pool({connectionString:databaseUrl});app=await createBlockslipsApp(loadRuntimeConfig({NODE_ENV:"test",DATABASE_URL:databaseUrl}));});
  afterAll(async()=>{await app.close();await pool.end();});

  it("proves zero canonical variance and enforces maker-checker repair decisions",async()=>{
    const base=`/v1/organizations/${sandboxIds.operationsOrganizationId}/accounting/reconciliation`;
    const workspace=await app.inject({method:"GET",url:`${base}/runs`,headers:{authorization:operatorAuth}});expect(workspace.statusCode).toBe(200);
    const hidden=await app.inject({method:"GET",url:`${base}/runs`,headers:{authorization:`Bearer sandbox:${sandboxIds.sellerUserId}`}});expect(hidden.statusCode).toBe(404);
    const key=randomUUID();const headers=commandHeaders(operatorAuth,key);const command={sandboxAcknowledged:true};
    const created=await app.inject({method:"POST",url:`${base}/runs`,headers,payload:command});const replay=await app.inject({method:"POST",url:`${base}/runs`,headers,payload:command});
    expect(created.statusCode,created.body).toBe(201);expect(replay.headers["idempotency-replayed"]).toBe("true");expect(replay.json()).toEqual(created.json());
    expect(created.json().resource).toMatchObject({state:"completed",version:2});
    const runId=created.json().resource.id as string;const detail=await app.inject({method:"GET",url:`${base}/runs/${runId}`,headers:{authorization:operatorAuth}});expect(detail.statusCode).toBe(200);expect(detail.json()).toMatchObject({run:{state:"completed",variance:"0",exceptionCount:0},exceptions:[]});expect(BigInt(detail.json().run.totalDebit)).toBe(BigInt(detail.json().run.totalCredit));expect(detail.json().run.ledgerEventCount).toBeGreaterThan(0);

    const fixtureHash=`fixture-${randomUUID()}`;const fixtureStart=new Date(Date.now()-1000).toISOString();
    await pool.query("INSERT INTO accounting.journal_entries(id,organization_id,transaction_hash,account_code,asset_contract,debit,credit,effective_at) VALUES($1,$2,$3,'fixture_unbalanced',$4,10,0,clock_timestamp())",[randomUUID(),sandboxIds.sellerOrganizationId,fixtureHash,sandboxIds.usdcAssetContract]);
    let exceptionRunId:string|undefined;
    try{
      const exceptionRun=await app.inject({method:"POST",url:`${base}/runs`,headers:commandHeaders(operatorAuth,randomUUID()),payload:{windowStart:fixtureStart,sandboxAcknowledged:true}});expect(exceptionRun.statusCode,exceptionRun.body).toBe(201);expect(exceptionRun.json().resource.state).toBe("completed_with_exceptions");exceptionRunId=exceptionRun.json().resource.id;
      const exceptionDetail=await app.inject({method:"GET",url:`${base}/runs/${exceptionRunId}`,headers:{authorization:operatorAuth}});expect(exceptionDetail.json().run).toMatchObject({variance:"10",exceptionCount:3});expect(exceptionDetail.json().exceptions.map((item:{exceptionCode:string})=>item.exceptionCode).sort()).toEqual(["global_variance","orphan_journals","unbalanced_organization"]);
      const exceptionId=exceptionDetail.json().exceptions[0].id as string;
      const proposed=await app.inject({method:"POST",url:`${base}/exceptions/${exceptionId}/repairs`,headers:commandHeaders(operatorAuth,randomUUID()),payload:{action:"mark_expected_exception",rationale:"Known deterministic imbalance fixture for maker-checker integration coverage.",sandboxAcknowledged:true}});expect(proposed.statusCode,proposed.body).toBe(201);const repairId=proposed.json().resource.id as string;
      const selfApproval=await app.inject({method:"POST",url:`${base}/repairs/${repairId}/decisions`,headers:commandHeaders(operatorAuth,randomUUID()),payload:{expectedVersion:1,approve:true,sandboxAcknowledged:true}});expect(selfApproval.statusCode).toBe(409);expect(selfApproval.json().code).toBe("MAKER_CHECKER_VIOLATION");
      const approved=await app.inject({method:"POST",url:`${base}/repairs/${repairId}/decisions`,headers:commandHeaders(approverAuth,randomUUID()),payload:{expectedVersion:1,approve:true,sandboxAcknowledged:true}});expect(approved.statusCode,approved.body).toBe(201);expect(approved.json().resource).toMatchObject({state:"applied",version:3});
      const repaired=await app.inject({method:"GET",url:`${base}/runs/${exceptionRunId}`,headers:{authorization:operatorAuth}});expect(repaired.json().exceptions.find((item:{id:string})=>item.id===exceptionId)).toMatchObject({state:"resolved",version:2});expect(repaired.json().repairs[0]).toMatchObject({id:repairId,state:"applied",approvedByUserId:sandboxIds.operationsApproverUserId});
    }finally{
      await pool.query("DELETE FROM accounting.journal_entries WHERE transaction_hash=$1",[fixtureHash]);
      if(exceptionRunId){await pool.query("DELETE FROM accounting.repair_requests WHERE exception_id IN(SELECT id FROM accounting.reconciliation_exceptions WHERE run_id=$1)",[exceptionRunId]);await pool.query("DELETE FROM accounting.reconciliation_exceptions WHERE run_id=$1",[exceptionRunId]);await pool.query("DELETE FROM accounting.reconciliation_runs WHERE id=$1",[exceptionRunId]);}
    }
  });
});
function commandHeaders(authorization:string,key:string){return{authorization,"content-type":"application/json","x-csrf-token":"sandbox-csrf","idempotency-key":key};}
