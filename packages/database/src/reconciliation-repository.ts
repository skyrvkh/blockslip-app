import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export class ReconciliationError extends Error {
  public constructor(public readonly code:
    | "RUN_NOT_FOUND"
    | "EXCEPTION_NOT_FOUND"
    | "REPAIR_NOT_FOUND"
    | "VERSION_CONFLICT"
    | "REPAIR_STATE_CONFLICT"
    | "MAKER_CHECKER_VIOLATION"
    | "IDEMPOTENCY_KEY_REUSE"
    | "IDEMPOTENCY_IN_PROGRESS") { super(code); }
}

type CommandResult = Readonly<{
  replayed: boolean;
  resource: { id: string; state: string; version: number; route: string };
  auditEventId: string;
}>;

export class ReconciliationRepository {
  public constructor(private readonly pool: Pool) {}

  public async workspace(operatorOrganizationId: string) {
    const runs = await this.pool.query<{
      id:string;state:string;policy_version:string;cutoff_ledger:string;window_start:Date;window_end:Date;
      ledger_event_count:number;journal_entry_count:number;total_debit:string;total_credit:string;variance:string;
      exception_count:number;started_at:Date;completed_at:Date|null;version:number;
    }>("SELECT id,state,policy_version,cutoff_ledger::text,window_start,window_end,ledger_event_count,journal_entry_count,total_debit::text,total_credit::text,variance::text,exception_count,started_at,completed_at,version FROM accounting.reconciliation_runs ORDER BY started_at DESC,id DESC LIMIT 50");
    const open = await this.pool.query<{ count:number }>("SELECT count(*)::int count FROM accounting.reconciliation_exceptions WHERE state IN('open','acknowledged')");
    const latest = runs.rows[0];
    return {
      profile:"sandbox_testnet" as const,
      summary:{
        runs:runs.rowCount??0,
        openExceptions:open.rows[0]?.count??0,
        latestVariance:latest?.variance??"0",
        latestState:latest?.state??"not_run",
      },
      runs:runs.rows.map(row=>({
        id:row.id,state:row.state,policyVersion:row.policy_version,cutoffLedger:row.cutoff_ledger,
        windowStart:row.window_start.toISOString(),windowEnd:row.window_end.toISOString(),
        ledgerEventCount:row.ledger_event_count,journalEntryCount:row.journal_entry_count,
        totalDebit:row.total_debit,totalCredit:row.total_credit,variance:row.variance,
        exceptionCount:row.exception_count,startedAt:row.started_at.toISOString(),completedAt:row.completed_at?.toISOString()??null,
        version:row.version,route:`/app/organizations/${operatorOrganizationId}/operations/reconciliation/${row.id}`,
      })),
      policy:{version:"sandbox-reconciliation-v1",network:"testnet",makerCheckerRequired:true},
      observedAt:new Date().toISOString(),
    };
  }

  public async detail(operatorOrganizationId:string,runId:string){
    const run=await this.pool.query<{id:string;state:string;policy_version:string;cutoff_ledger:string;window_start:Date;window_end:Date;ledger_event_count:number;journal_entry_count:number;total_debit:string;total_credit:string;variance:string;exception_count:number;started_at:Date;completed_at:Date|null;version:number}>("SELECT id,state,policy_version,cutoff_ledger::text,window_start,window_end,ledger_event_count,journal_entry_count,total_debit::text,total_credit::text,variance::text,exception_count,started_at,completed_at,version FROM accounting.reconciliation_runs WHERE id=$1",[runId]);
    const row=run.rows[0];if(!row)return null;
    const exceptions=await this.pool.query<{id:string;exception_code:string;transaction_hash:string|null;organization_id:string|null;expected_amount:string|null;actual_amount:string|null;state:string;version:number;created_at:Date;updated_at:Date}>("SELECT id,exception_code,transaction_hash,organization_id,expected_amount::text,actual_amount::text,state,version,created_at,updated_at FROM accounting.reconciliation_exceptions WHERE run_id=$1 ORDER BY created_at,id",[runId]);
    const repairs=await this.pool.query<{id:string;exception_id:string;action:string;state:string;version:number;proposed_by_user_id:string;approved_by_user_id:string|null;proposed_at:Date;decided_at:Date|null;applied_at:Date|null}>("SELECT r.id,r.exception_id,r.action,r.state,r.version,r.proposed_by_user_id,r.approved_by_user_id,r.proposed_at,r.decided_at,r.applied_at FROM accounting.repair_requests r JOIN accounting.reconciliation_exceptions e ON e.id=r.exception_id WHERE e.run_id=$1 ORDER BY r.proposed_at,r.id",[runId]);
    return{profile:"sandbox_testnet" as const,run:{id:row.id,state:row.state,policyVersion:row.policy_version,cutoffLedger:row.cutoff_ledger,windowStart:row.window_start.toISOString(),windowEnd:row.window_end.toISOString(),ledgerEventCount:row.ledger_event_count,journalEntryCount:row.journal_entry_count,totalDebit:row.total_debit,totalCredit:row.total_credit,variance:row.variance,exceptionCount:row.exception_count,startedAt:row.started_at.toISOString(),completedAt:row.completed_at?.toISOString()??null,version:row.version},exceptions:exceptions.rows.map(item=>({...item,exceptionCode:item.exception_code,transactionHash:item.transaction_hash,organizationId:item.organization_id,expectedAmount:item.expected_amount,actualAmount:item.actual_amount,createdAt:item.created_at.toISOString(),updatedAt:item.updated_at.toISOString(),exception_code:undefined,transaction_hash:undefined,organization_id:undefined,expected_amount:undefined,actual_amount:undefined,created_at:undefined,updated_at:undefined})),repairs:repairs.rows.map(item=>({id:item.id,exceptionId:item.exception_id,action:item.action,state:item.state,version:item.version,proposedByUserId:item.proposed_by_user_id,approvedByUserId:item.approved_by_user_id,proposedAt:item.proposed_at.toISOString(),decidedAt:item.decided_at?.toISOString()??null,appliedAt:item.applied_at?.toISOString()??null})),permittedActions:{run:true,proposeRepair:exceptions.rows.some(item=>item.state!=="resolved"),approveRepair:repairs.rows.some(item=>item.state==="proposed")},operatorOrganizationId};
  }

  public async run(input:{operatorOrganizationId:string;actorUserId:string;windowStart?:Date;idempotencyKey:string;requestHash:Buffer;correlationId:string}):Promise<CommandResult>{
    const client=await this.pool.connect();const key=`reconciliation:run:${input.actorUserId}:${input.idempotencyKey}`;
    try{await client.query("BEGIN ISOLATION LEVEL REPEATABLE READ");const replay=await this.reserve(client,input.operatorOrganizationId,key,input.requestHash);if(replay){await client.query("COMMIT");return replay;}
      const now=new Date();const windowStart=input.windowStart??new Date(0);const runId=randomUUID();
      const cutoff=await client.query<{ledger:string}>("SELECT COALESCE(max(ledger_sequence),0)::text ledger FROM accounting.ledger_events WHERE network='testnet' AND observed_at>=$1 AND observed_at<=$2",[windowStart,now]);
      await client.query("INSERT INTO accounting.reconciliation_runs(id,operator_organization_id,network,state,policy_version,cutoff_ledger,window_start,window_end,started_at) VALUES($1,$2,'testnet','running','sandbox-reconciliation-v1',$3,$4,$5,$5)",[runId,input.operatorOrganizationId,cutoff.rows[0]!.ledger,windowStart,now]);
      const totals=await client.query<{events:number;journals:number;debit:string;credit:string}>(`SELECT
        (SELECT count(*)::int FROM accounting.ledger_events WHERE network='testnet' AND observed_at>=$1 AND observed_at<=$2) events,
        (SELECT count(*)::int FROM accounting.journal_entries WHERE effective_at>=$1 AND effective_at<=$2) journals,
        COALESCE((SELECT sum(debit) FROM accounting.journal_entries WHERE effective_at>=$1 AND effective_at<=$2),0)::text debit,
        COALESCE((SELECT sum(credit) FROM accounting.journal_entries WHERE effective_at>=$1 AND effective_at<=$2),0)::text credit`,[windowStart,now]);
      const exceptions:Array<{code:string;transactionHash:string|null;organizationId:string|null;expected:string|null;actual:string|null}>=[];
      const missing=await client.query<{transaction_hash:string}>("SELECT e.transaction_hash FROM accounting.ledger_events e LEFT JOIN accounting.journal_entries j ON j.transaction_hash=e.transaction_hash WHERE e.network='testnet' AND e.observed_at>=$1 AND e.observed_at<=$2 GROUP BY e.transaction_hash HAVING count(j.id)=0",[windowStart,now]);
      for(const row of missing.rows)exceptions.push({code:"missing_journals",transactionHash:row.transaction_hash,organizationId:null,expected:"1",actual:"0"});
      const orphan=await client.query<{transaction_hash:string}>("SELECT j.transaction_hash FROM accounting.journal_entries j LEFT JOIN accounting.ledger_events e ON e.network='testnet' AND e.transaction_hash=j.transaction_hash WHERE j.effective_at>=$1 AND j.effective_at<=$2 AND j.transaction_hash IS NOT NULL GROUP BY j.transaction_hash HAVING count(e.id)=0",[windowStart,now]);
      for(const row of orphan.rows)exceptions.push({code:"orphan_journals",transactionHash:row.transaction_hash,organizationId:null,expected:"1",actual:"0"});
      const unbalanced=await client.query<{transaction_hash:string;organization_id:string;debit:string;credit:string}>("SELECT transaction_hash,organization_id,sum(debit)::text debit,sum(credit)::text credit FROM accounting.journal_entries WHERE effective_at>=$1 AND effective_at<=$2 GROUP BY transaction_hash,organization_id HAVING sum(debit)<>sum(credit)",[windowStart,now]);
      for(const row of unbalanced.rows)exceptions.push({code:"unbalanced_organization",transactionHash:row.transaction_hash,organizationId:row.organization_id,expected:row.credit,actual:row.debit});
      const total=totals.rows[0]!;const variance=BigInt(total.debit)-BigInt(total.credit);
      if(variance!==0n)exceptions.push({code:"global_variance",transactionHash:null,organizationId:null,expected:total.credit,actual:total.debit});
      for(const item of exceptions)await client.query("INSERT INTO accounting.reconciliation_exceptions(id,run_id,exception_code,transaction_hash,organization_id,expected_amount,actual_amount,state,created_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,'open',$8,$8)",[randomUUID(),runId,item.code,item.transactionHash,item.organizationId,item.expected,item.actual,now]);
      const state=exceptions.length?"completed_with_exceptions":"completed";
      await client.query("UPDATE accounting.reconciliation_runs SET state=$2,ledger_event_count=$3,journal_entry_count=$4,total_debit=$5,total_credit=$6,variance=$7,exception_count=$8,completed_at=$9,version=version+1 WHERE id=$1",[runId,state,total.events,total.journals,total.debit,total.credit,variance.toString(),exceptions.length,now]);
      const result=await this.record(client,{organizationId:input.operatorOrganizationId,actorUserId:input.actorUserId,aggregateId:runId,eventType:"accounting.reconciliation.completed",outboxType:"accounting.reconciliation.completed.v1",correlationId:input.correlationId,now,detail:{state,cutoffLedger:cutoff.rows[0]!.ledger,variance:variance.toString(),exceptionCount:exceptions.length},resource:{id:runId,state,version:2,route:`/app/organizations/${input.operatorOrganizationId}/operations/reconciliation/${runId}`}});
      await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",[input.operatorOrganizationId,key,result]);await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }

  public async proposeRepair(input:{operatorOrganizationId:string;actorUserId:string;exceptionId:string;action:"mark_expected_exception";rationale:string;idempotencyKey:string;requestHash:Buffer;correlationId:string}):Promise<CommandResult>{
    const client=await this.pool.connect();const key=`reconciliation:repair:propose:${input.actorUserId}:${input.exceptionId}:${input.idempotencyKey}`;
    try{await client.query("BEGIN");const replay=await this.reserve(client,input.operatorOrganizationId,key,input.requestHash);if(replay){await client.query("COMMIT");return replay;}const exception=await client.query<{state:string}>("SELECT state FROM accounting.reconciliation_exceptions WHERE id=$1 FOR UPDATE",[input.exceptionId]);if(!exception.rowCount)throw new ReconciliationError("EXCEPTION_NOT_FOUND");if(exception.rows[0]!.state==="resolved")throw new ReconciliationError("REPAIR_STATE_CONFLICT");const now=new Date();const repairId=randomUUID();const rationaleHash=createHash("sha256").update("blockslips:repair-rationale:v1").update(input.rationale).digest();await client.query("INSERT INTO accounting.repair_requests(id,exception_id,operator_organization_id,proposed_by_user_id,action,rationale_hash,state,proposed_at,updated_at) VALUES($1,$2,$3,$4,$5,$6,'proposed',$7,$7)",[repairId,input.exceptionId,input.operatorOrganizationId,input.actorUserId,input.action,rationaleHash,now]);const result=await this.record(client,{organizationId:input.operatorOrganizationId,actorUserId:input.actorUserId,aggregateId:repairId,eventType:"accounting.repair.proposed",outboxType:"accounting.repair.proposed.v1",correlationId:input.correlationId,now,detail:{exceptionId:input.exceptionId,action:input.action},resource:{id:repairId,state:"proposed",version:1,route:`/app/organizations/${input.operatorOrganizationId}/operations/reconciliation`}});await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",[input.operatorOrganizationId,key,result]);await client.query("COMMIT");return result;}catch(error){await client.query("ROLLBACK");if(typeof error==="object"&&error!==null&&"code"in error&&error.code==="23505")throw new ReconciliationError("REPAIR_STATE_CONFLICT");throw error;}finally{client.release();}
  }

  public async approveRepair(input:{operatorOrganizationId:string;actorUserId:string;repairId:string;expectedVersion:number;approve:boolean;idempotencyKey:string;requestHash:Buffer;correlationId:string}):Promise<CommandResult>{
    const client=await this.pool.connect();const key=`reconciliation:repair:approve:${input.actorUserId}:${input.repairId}:${input.idempotencyKey}`;
    try{await client.query("BEGIN");const replay=await this.reserve(client,input.operatorOrganizationId,key,input.requestHash);if(replay){await client.query("COMMIT");return replay;}const current=await client.query<{state:string;version:number;proposed_by_user_id:string;exception_id:string;action:string}>("SELECT state,version,proposed_by_user_id,exception_id,action FROM accounting.repair_requests WHERE id=$1 AND operator_organization_id=$2 FOR UPDATE",[input.repairId,input.operatorOrganizationId]);const row=current.rows[0];if(!row)throw new ReconciliationError("REPAIR_NOT_FOUND");if(row.version!==input.expectedVersion)throw new ReconciliationError("VERSION_CONFLICT");if(row.state!=="proposed")throw new ReconciliationError("REPAIR_STATE_CONFLICT");if(row.proposed_by_user_id===input.actorUserId)throw new ReconciliationError("MAKER_CHECKER_VIOLATION");const now=new Date();const state=input.approve?"approved":"rejected";const updated=await client.query<{version:number}>("UPDATE accounting.repair_requests SET state=$2,approved_by_user_id=$3,decided_at=$4,updated_at=$4,version=version+1 WHERE id=$1 RETURNING version",[input.repairId,state,input.actorUserId,now]);if(input.approve&&row.action==="mark_expected_exception"){const resolutionHash=createHash("sha256").update("blockslips:expected-exception:v1").update(input.repairId).digest();await client.query("UPDATE accounting.reconciliation_exceptions SET state='resolved',resolution_hash=$2,version=version+1,updated_at=$3 WHERE id=$1",[row.exception_id,resolutionHash,now]);await client.query("UPDATE accounting.repair_requests SET state='applied',applied_at=$2,updated_at=$2,version=version+1 WHERE id=$1",[input.repairId,now]);}
      const finalState=input.approve&&row.action==="mark_expected_exception"?"applied":state;const version=updated.rows[0]!.version+(finalState==="applied"?1:0);const result=await this.record(client,{organizationId:input.operatorOrganizationId,actorUserId:input.actorUserId,aggregateId:input.repairId,eventType:"accounting.repair.decided",outboxType:"accounting.repair.decided.v1",correlationId:input.correlationId,now,detail:{exceptionId:row.exception_id,state:finalState},resource:{id:input.repairId,state:finalState,version,route:`/app/organizations/${input.operatorOrganizationId}/operations/reconciliation`}});await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=200,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2",[input.operatorOrganizationId,key,result]);await client.query("COMMIT");return result;
    }catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }

  private async reserve(client:PoolClient,organizationId:string,key:string,hash:Buffer):Promise<CommandResult|null>{const inserted=await client.query("INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key",[organizationId,key,hash]);if(inserted.rowCount)return null;const existing=await client.query<{request_hash:Buffer;status:string;response_body:CommandResult}>("SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE",[organizationId,key]);const row=existing.rows[0]!;if(!row.request_hash.equals(hash))throw new ReconciliationError("IDEMPOTENCY_KEY_REUSE");if(row.status!=="completed"||!row.response_body)throw new ReconciliationError("IDEMPOTENCY_IN_PROGRESS");return{...row.response_body,replayed:true};}
  private async record(client:PoolClient,input:{organizationId:string;actorUserId:string;aggregateId:string;eventType:string;outboxType:string;correlationId:string;now:Date;detail:object;resource:CommandResult["resource"]}):Promise<CommandResult>{const auditEventId=randomUUID();await client.query("INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'reconciliation',$5,$6,$7,$8)",[auditEventId,input.organizationId,input.actorUserId,input.eventType,input.aggregateId,input.correlationId,input.detail,input.now]);await client.query("INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'reconciliation',$2,$3,$4,$5)",[randomUUID(),input.aggregateId,input.outboxType,input.detail,input.now]);return{replayed:false,resource:input.resource,auditEventId};}
}
