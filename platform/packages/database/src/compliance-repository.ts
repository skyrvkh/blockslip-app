import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type ScreeningProviderResult = Readonly<{
  provider: "deterministic_mock";
  providerRequestId: string;
  result: "clear" | "review" | "potential_match";
  reasonCodes: string[];
  policyVersion: string;
}>;

export class ComplianceError extends Error {
  public constructor(
    public readonly code:
      | "COUNTERPARTY_NOT_FOUND"
      | "CASE_NOT_FOUND"
      | "VERSION_CONFLICT"
      | "CASE_STATE_CONFLICT"
      | "IDEMPOTENCY_KEY_REUSE"
      | "IDEMPOTENCY_IN_PROGRESS",
  ) {
    super(code);
  }
}

type ComplianceCommandResult = Readonly<{
  replayed: boolean;
  profile: { organizationId: string; state: string; version: number };
  screening?: { id: string; result: string };
  complianceCase?: { id: string; state: string; version: number } | null;
  auditEventId: string;
}>;

export class ComplianceRepository {
  public constructor(private readonly pool: Pool) {}

  public async workspace(operatorOrganizationId: string) {
    const result = await this.pool.query<{
      organization_id: string;
      display_name: string;
      state: string;
      risk_tier: string | null;
      jurisdiction: string;
      version: number;
      next_review_at: Date | null;
      screening_result: string | null;
      screening_at: Date | null;
      case_id: string | null;
      case_state: string | null;
    }>(`SELECT p.organization_id,o.display_name,p.state,p.risk_tier,p.jurisdiction,p.version,p.next_review_at,
      s.result screening_result,s.screened_at screening_at,c.id case_id,c.state case_state
      FROM compliance.business_profiles p JOIN platform.organizations o ON o.id=p.organization_id
      LEFT JOIN LATERAL(SELECT result,screened_at FROM compliance.screenings WHERE subject_organization_id=p.organization_id ORDER BY screened_at DESC,id DESC LIMIT 1)s ON true
      LEFT JOIN compliance.cases c ON c.subject_organization_id=p.organization_id AND c.state IN('open','in_review','escalated')
      ORDER BY CASE WHEN c.id IS NOT NULL THEN 0 WHEN p.state='needs_information' THEN 1 ELSE 2 END,o.display_name`);
    return {
      profile: "sandbox_testnet" as const,
      summary: {
        counterparties: result.rowCount ?? 0,
        approved: result.rows.filter((row) => row.state === "approved").length,
        openCases: result.rows.filter((row) => row.case_id).length,
        reviewsDue: result.rows.filter((row) => row.next_review_at && row.next_review_at <= new Date()).length,
      },
      items: result.rows.map((row) => ({
        organizationId: row.organization_id,
        displayLabel: row.display_name,
        state: row.state,
        riskTier: row.risk_tier,
        jurisdiction: row.jurisdiction,
        version: row.version,
        nextReviewAt: row.next_review_at?.toISOString() ?? null,
        latestScreening: row.screening_result
          ? { result: row.screening_result, screenedAt: row.screening_at!.toISOString() }
          : null,
        activeCase: row.case_id ? { id: row.case_id, state: row.case_state } : null,
        route: `/app/organizations/${operatorOrganizationId}/compliance/counterparties/${row.organization_id}`,
      })),
      observedAt: new Date().toISOString(),
    };
  }

  public async detail(subjectOrganizationId: string) {
    const profile = await this.pool.query<{
      organization_id: string;
      display_name: string;
      state: string;
      risk_tier: string | null;
      jurisdiction: string;
      policy_version: string;
      version: number;
      last_reviewed_at: Date | null;
      next_review_at: Date | null;
    }>(`SELECT p.organization_id,o.display_name,p.state,p.risk_tier,p.jurisdiction,p.policy_version,p.version,p.last_reviewed_at,p.next_review_at
      FROM compliance.business_profiles p JOIN platform.organizations o ON o.id=p.organization_id WHERE p.organization_id=$1`, [subjectOrganizationId]);
    const row = profile.rows[0];
    if (!row) return null;
    const [owners, screenings, cases, qualifications] = await Promise.all([
      this.pool.query<{ id: string; ownership_basis_points: number; verification_state: string }>("SELECT id,ownership_basis_points,verification_state FROM compliance.beneficial_owners WHERE organization_id=$1 ORDER BY ownership_basis_points DESC,id", [subjectOrganizationId]),
      this.pool.query<{ id: string; result: string; reason_codes: string[]; policy_version: string; screened_at: Date; expires_at: Date }>("SELECT id,result,reason_codes,policy_version,screened_at,expires_at FROM compliance.screenings WHERE subject_organization_id=$1 ORDER BY screened_at DESC,id DESC LIMIT 50", [subjectOrganizationId]),
      this.pool.query<{ id: string; state: string; reason_code: string; outcome: string | null; version: number; opened_at: Date; resolved_at: Date | null }>("SELECT id,state,reason_code,outcome,version,opened_at,resolved_at FROM compliance.cases WHERE subject_organization_id=$1 ORDER BY opened_at DESC,id DESC LIMIT 50", [subjectOrganizationId]),
      this.pool.query<{ qualification: string; state: string; effective_at: Date; expires_at: Date }>("SELECT qualification,state,effective_at,expires_at FROM compliance.qualifications WHERE subject_organization_id=$1 ORDER BY qualification", [subjectOrganizationId]),
    ]);
    return {
      profile: "sandbox_testnet" as const,
      counterparty: {
        organizationId: row.organization_id,
        displayLabel: row.display_name,
        state: row.state,
        riskTier: row.risk_tier,
        jurisdiction: row.jurisdiction,
        policyVersion: row.policy_version,
        version: row.version,
        lastReviewedAt: row.last_reviewed_at?.toISOString() ?? null,
        nextReviewAt: row.next_review_at?.toISOString() ?? null,
      },
      beneficialOwnership: {
        records: owners.rows.map((owner) => ({ id: owner.id, ownershipBasisPoints: owner.ownership_basis_points, verificationState: owner.verification_state })),
        totalBasisPoints: owners.rows.reduce((total, owner) => total + owner.ownership_basis_points, 0),
        identityDataStored: false,
      },
      screenings: screenings.rows.map((screening) => ({ id: screening.id, result: screening.result, reasonCodes: screening.reason_codes, policyVersion: screening.policy_version, screenedAt: screening.screened_at.toISOString(), expiresAt: screening.expires_at.toISOString() })),
      cases: cases.rows.map((item) => ({ id: item.id, state: item.state, reasonCode: item.reason_code, outcome: item.outcome, version: item.version, openedAt: item.opened_at.toISOString(), resolvedAt: item.resolved_at?.toISOString() ?? null })),
      qualifications: qualifications.rows.map((item) => ({ qualification: item.qualification, state: item.state, effectiveAt: item.effective_at.toISOString(), expiresAt: item.expires_at.toISOString() })),
      permittedActions: { screen: true, decide: cases.rows.some((item) => ["open", "in_review", "escalated"].includes(item.state)) },
      disclosure: "Fictional identities and deterministic mock screening only. This is not real KYB, sanctions clearance, or legal approval.",
    };
  }

  public async recordScreening(input: {
    operatorOrganizationId: string;
    actorUserId: string;
    subjectOrganizationId: string;
    expectedProfileVersion: number;
    provider: ScreeningProviderResult;
    checks: string[];
    idempotencyKey: string;
    requestHash: Buffer;
    correlationId: string;
  }): Promise<ComplianceCommandResult> {
    const client = await this.pool.connect();
    const key = `compliance:screen:${input.actorUserId}:${input.subjectOrganizationId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(client, input.operatorOrganizationId, key, input.requestHash);
      if (replay) { await client.query("COMMIT"); return replay; }
      const profile = await client.query<{ state: string; version: number }>("SELECT state,version FROM compliance.business_profiles WHERE organization_id=$1 FOR UPDATE", [input.subjectOrganizationId]);
      if (!profile.rowCount) throw new ComplianceError("COUNTERPARTY_NOT_FOUND");
      if (profile.rows[0]!.version !== input.expectedProfileVersion)
        throw new ComplianceError("VERSION_CONFLICT");
      const now = new Date();
      const screeningId = randomUUID();
      await client.query(`INSERT INTO compliance.screenings(id,operator_organization_id,subject_organization_id,provider,provider_request_id,checks,result,reason_codes,policy_version,screened_at,expires_at)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10::timestamptz+interval '90 days')`, [screeningId,input.operatorOrganizationId,input.subjectOrganizationId,input.provider.provider,input.provider.providerRequestId,input.checks,input.provider.result,JSON.stringify(input.provider.reasonCodes),input.provider.policyVersion,now]);
      const nextState = input.provider.result === "clear" ? "approved" : "needs_information";
      const riskTier = input.provider.result === "clear" ? "low" : input.provider.result === "review" ? "medium" : "high";
      const updated = await client.query<{ version: number }>("UPDATE compliance.business_profiles SET state=$2,risk_tier=$3,policy_version=$4,last_reviewed_at=$5,next_review_at=$5::timestamptz+interval '90 days',version=version+1,updated_at=$5 WHERE organization_id=$1 RETURNING version", [input.subjectOrganizationId,nextState,riskTier,input.provider.policyVersion,now]);
      let complianceCase: { id: string; state: string; version: number } | null = null;
      if (input.provider.result !== "clear") {
        const existing = await client.query<{ id: string; state: string; version: number }>("SELECT id,state,version FROM compliance.cases WHERE subject_organization_id=$1 AND state IN('open','in_review','escalated') FOR UPDATE", [input.subjectOrganizationId]);
        if (existing.rowCount) complianceCase = existing.rows[0]!;
        else {
          complianceCase = { id: randomUUID(), state: "open", version: 1 };
          await client.query("INSERT INTO compliance.cases(id,operator_organization_id,subject_organization_id,screening_id,state,reason_code,opened_at,updated_at) VALUES($1,$2,$3,$4,'open',$5,$6,$6)", [complianceCase.id,input.operatorOrganizationId,input.subjectOrganizationId,screeningId,input.provider.reasonCodes[0] ?? "MANUAL_REVIEW",now]);
        }
      }
      const result = await this.record(client, { operatorOrganizationId: input.operatorOrganizationId, actorUserId: input.actorUserId, subjectOrganizationId: input.subjectOrganizationId, aggregateId: screeningId, eventType: "compliance.screening.completed", outboxType: "compliance.screening.completed.v1", correlationId: input.correlationId, now, detail: { result: input.provider.result, caseId: complianceCase?.id ?? null }, profile: { organizationId: input.subjectOrganizationId, state: nextState, version: updated.rows[0]!.version }, screening: { id: screeningId, result: input.provider.result }, complianceCase });
      await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=201,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2", [input.operatorOrganizationId,key,result]);
      await client.query("COMMIT");
      return result;
    } catch (error) { await client.query("ROLLBACK"); throw error; } finally { client.release(); }
  }

  public async decideCase(input: { operatorOrganizationId: string; actorUserId: string; caseId: string; expectedVersion: number; outcome: "approve" | "needs_information" | "suspend" | "false_positive"; rationale: string; idempotencyKey: string; requestHash: Buffer; correlationId: string }): Promise<ComplianceCommandResult> {
    const client = await this.pool.connect();
    const key = `compliance:case:${input.actorUserId}:${input.caseId}:${input.idempotencyKey}`;
    try {
      await client.query("BEGIN");
      const replay = await this.reserve(client,input.operatorOrganizationId,key,input.requestHash);
      if (replay) { await client.query("COMMIT"); return replay; }
      const current = await client.query<{ subject_organization_id: string; state: string; version: number }>("SELECT subject_organization_id,state,version FROM compliance.cases WHERE id=$1 AND operator_organization_id=$2 FOR UPDATE", [input.caseId,input.operatorOrganizationId]);
      const row = current.rows[0];
      if (!row) throw new ComplianceError("CASE_NOT_FOUND");
      if (row.version !== input.expectedVersion) throw new ComplianceError("VERSION_CONFLICT");
      if (!["open","in_review","escalated"].includes(row.state)) throw new ComplianceError("CASE_STATE_CONFLICT");
      const now = new Date();
      const decisionHash = createHash("sha256").update("blockslips:compliance-decision:v1").update(input.caseId).update(input.outcome).update(input.rationale).digest();
      const updatedCase = await client.query<{ version: number }>("UPDATE compliance.cases SET state='resolved',outcome=$2,decision_hash=$3,assigned_user_id=$4,resolved_at=$5,updated_at=$5,version=version+1 WHERE id=$1 RETURNING version", [input.caseId,input.outcome,decisionHash,input.actorUserId,now]);
      const nextState = ["approve","false_positive"].includes(input.outcome) ? "approved" : input.outcome === "suspend" ? "suspended" : "needs_information";
      const profile = await client.query<{ version: number }>("UPDATE compliance.business_profiles SET state=$2,last_reviewed_at=$3,next_review_at=$3::timestamptz+interval '90 days',version=version+1,updated_at=$3 WHERE organization_id=$1 RETURNING version", [row.subject_organization_id,nextState,now]);
      if (input.outcome === "suspend") await client.query("UPDATE compliance.qualifications SET state='suspended',updated_at=$2 WHERE subject_organization_id=$1 AND state='active'", [row.subject_organization_id,now]);
      const result = await this.record(client,{ operatorOrganizationId: input.operatorOrganizationId,actorUserId: input.actorUserId,subjectOrganizationId: row.subject_organization_id,aggregateId: input.caseId,eventType:"compliance.case.resolved",outboxType:"compliance.case.resolved.v1",correlationId:input.correlationId,now,detail:{outcome:input.outcome,decisionHash:decisionHash.toString("hex")},profile:{organizationId:row.subject_organization_id,state:nextState,version:profile.rows[0]!.version},complianceCase:{id:input.caseId,state:"resolved",version:updatedCase.rows[0]!.version}});
      await client.query("UPDATE platform.idempotency_records SET status='completed',response_status=200,response_body=$3 WHERE organization_id=$1 AND idempotency_key=$2", [input.operatorOrganizationId,key,result]);
      await client.query("COMMIT");
      return result;
    } catch(error){await client.query("ROLLBACK");throw error;}finally{client.release();}
  }

  private async reserve(client: PoolClient, organizationId: string, key: string, hash: Buffer): Promise<ComplianceCommandResult | null> {
    const inserted = await client.query("INSERT INTO platform.idempotency_records(organization_id,idempotency_key,request_hash,status,expires_at) VALUES($1,$2,$3,'reserved',clock_timestamp()+interval '24 hours') ON CONFLICT DO NOTHING RETURNING idempotency_key", [organizationId,key,hash]);
    if (inserted.rowCount) return null;
    const existing = await client.query<{ request_hash: Buffer; status: string; response_body: ComplianceCommandResult }>("SELECT request_hash,status,response_body FROM platform.idempotency_records WHERE organization_id=$1 AND idempotency_key=$2 FOR UPDATE", [organizationId,key]);
    const row = existing.rows[0]!;
    if (!row.request_hash.equals(hash)) throw new ComplianceError("IDEMPOTENCY_KEY_REUSE");
    if (row.status !== "completed" || !row.response_body) throw new ComplianceError("IDEMPOTENCY_IN_PROGRESS");
    return { ...row.response_body, replayed: true };
  }

  private async record(client: PoolClient,input:{operatorOrganizationId:string;actorUserId:string;subjectOrganizationId:string;aggregateId:string;eventType:string;outboxType:string;correlationId:string;now:Date;detail:object;profile:{organizationId:string;state:string;version:number};screening?:{id:string;result:string};complianceCase?:{id:string;state:string;version:number}|null}):Promise<ComplianceCommandResult>{
    const auditEventId=randomUUID();
    await client.query("INSERT INTO platform.audit_events(id,organization_id,actor_user_id,event_type,aggregate_type,aggregate_id,correlation_id,detail,occurred_at) VALUES($1,$2,$3,$4,'compliance',$5,$6,$7,$8)",[auditEventId,input.operatorOrganizationId,input.actorUserId,input.eventType,input.aggregateId,input.correlationId,{subjectOrganizationId:input.subjectOrganizationId,...input.detail},input.now]);
    await client.query("INSERT INTO platform.outbox(id,aggregate_type,aggregate_id,event_type,payload,occurred_at) VALUES($1,'compliance',$2,$3,$4,$5)",[randomUUID(),input.aggregateId,input.outboxType,{subjectOrganizationId:input.subjectOrganizationId,...input.detail},input.now]);
    return{replayed:false,profile:input.profile,...(input.screening?{screening:input.screening}:{}),...(input.complianceCase!==undefined?{complianceCase:input.complianceCase}:{}),auditEventId};
  }
}
