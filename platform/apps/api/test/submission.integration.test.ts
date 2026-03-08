import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import type { NestFastifyApplication } from "@nestjs/platform-fastify";
import { EvidenceRepository, migrateDatabase, sandboxIds, seedSandbox } from "@blockslips/database";
import { PrivateObjectStorage } from "@blockslips/documents";
import { processNext } from "@blockslips/document-worker/processor";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createBlockslipsApp } from "../src/app.js";
import { loadRuntimeConfig } from "../src/runtime-config.js";

const databaseUrl = process.env.TEST_DATABASE_URL ?? "postgresql://blockslips:blockslips_local@127.0.0.1:55432/blockslips";
const authorization = `Bearer sandbox:${sandboxIds.sellerUserId}`;
const invoicesPath = `/v1/organizations/${sandboxIds.sellerOrganizationId}/invoices`;
const pdf = Buffer.from(`%PDF-1.7\nFictional submission duplicate fixture ${randomUUID()}\n%%EOF`);
const storageConfig = { endpoint: process.env.S3_ENDPOINT ?? "http://127.0.0.1:59000", region: "us-east-1", accessKeyId: "blockslips", secretAccessKey: "blockslips_local_secret", bucket: "quarantine" };

describe("immutable invoice submission", () => {
  let app: NestFastifyApplication;
  let pool: Pool;
  let objects: PrivateObjectStorage;

  beforeAll(async () => {
    await migrateDatabase(databaseUrl); await seedSandbox(databaseUrl);
    pool = new Pool({ connectionString: databaseUrl }); objects = new PrivateObjectStorage(storageConfig);
    app = await createBlockslipsApp(loadRuntimeConfig({ NODE_ENV:"test",DATABASE_URL:databaseUrl,S3_ENDPOINT:storageConfig.endpoint }));
  });
  afterAll(async () => { await app.close(); await pool.end(); });

  async function readyInvoice(): Promise<string> {
    const created = await app.inject({ method:"POST",url:invoicesPath,headers:{authorization,"x-csrf-token":"sandbox-csrf","idempotency-key":randomUUID(),"content-type":"application/json"},payload:{data:{buyerId:sandboxIds.buyerId,invoiceReference:`SUB-${randomUUID()}`,issueDate:"2030-01-01",dueDate:"2030-02-01",assetContract:sandboxIds.usdcAssetContract,amountBaseUnits:"10000000000"}} });
    expect(created.statusCode).toBe(201); const invoiceId=created.json().invoice.id as string;
    const evidencePath=`${invoicesPath}/${invoiceId}/evidence`;
    const intent=await app.inject({method:"POST",url:`${evidencePath}/upload-intents`,headers:{authorization,"x-csrf-token":"sandbox-csrf","idempotency-key":randomUUID(),"content-type":"application/json"},payload:{expectedInvoiceVersion:1,data:{evidenceVersion:1,category:"invoice_pdf",displayName:"fictional-submission.pdf",declaredMimeType:"application/pdf",declaredSizeBytes:pdf.byteLength,sha256Hex:createHash("sha256").update(pdf).digest("hex")}}});
    expect(intent.statusCode).toBe(201); const upload=intent.json();
    expect((await fetch(upload.upload.url,{method:"PUT",headers:upload.upload.requiredHeaders,body:pdf})).status).toBe(200);
    expect((await app.inject({method:"POST",url:`${evidencePath}/documents/${upload.document.id}/complete`,headers:{authorization,"x-csrf-token":"sandbox-csrf"}})).statusCode).toBe(202);
    expect(await processNext(new EvidenceRepository(pool),objects,{info:vi.fn(),warn:vi.fn()})).toBe(true);
    const state=await pool.query("SELECT state,version,selected_evidence_set_id FROM invoice.invoices WHERE id=$1",[invoiceId]);
    expect(state.rows[0]).toMatchObject({state:"ready_to_submit",version:2,selected_evidence_set_id:expect.any(String)});
    return invoiceId;
  }

  async function context(invoiceId:string){return app.inject({method:"GET",url:`${invoicesPath}/${invoiceId}/submission-context`,headers:{authorization}});}
  async function submit(invoiceId:string,key:string,command:object,etag:string){return app.inject({method:"POST",url:`${invoicesPath}/${invoiceId}/submissions`,headers:{authorization,"x-csrf-token":"sandbox-csrf","idempotency-key":key,"if-match":etag,"content-type":"application/json"},payload:command});}

  it("loads without mutation, then atomically submits and replays exactly once", async () => {
    const invoiceId=await readyInvoice();
    const before=await pool.query("SELECT count(*)::int count FROM verification.reviews WHERE invoice_id=$1",[invoiceId]);
    const loaded=await context(invoiceId); expect(loaded.statusCode).toBe(200); expect(loaded.headers["cache-control"]).toBe("private, no-store"); expect(before.rows[0].count).toBe(0);
    const model=loaded.json(); expect(model).toMatchObject({invoice:{state:"ready_to_submit",version:2},evidence:{status:"ready",documents:[{scanStatus:"ready"}]},blockers:[],permittedActions:{submit:{enabled:true}}});
    expect(JSON.stringify(model)).not.toMatch(/canonicalHash|objectKey|commitmentSalt/);
    const command={expectedVersion:model.invoice.version,data:{evidenceVersionId:model.evidence.versionId,legalTextVersion:model.attestation.version,legalTextCommitment:model.attestation.commitment,attestationAccepted:true}};
    const key=randomUUID(); const first=await submit(invoiceId,key,command,loaded.headers.etag!); const replay=await submit(invoiceId,key,command,loaded.headers.etag!);
    expect(first.statusCode).toBe(202); expect(replay.statusCode).toBe(202); expect(replay.headers["idempotency-replayed"]).toBe("true"); expect(first.json()).toEqual(replay.json());
    expect(first.json()).toMatchObject({outcome:"submitted",invoice:{state:"submitted",version:3},verificationReview:{state:"pending"},duplicateReview:null,operation:{state:"accepted"}});
    const records=await pool.query(`SELECT
      (SELECT count(*) FROM invoice.legal_acceptances WHERE invoice_id=$1)::int legal,
      (SELECT count(*) FROM verification.reviews WHERE invoice_id=$1)::int reviews,
      (SELECT count(*) FROM platform.audit_events WHERE aggregate_id=$1 AND event_type='invoices.invoice.submitted')::int audits,
      (SELECT count(*) FROM platform.outbox WHERE aggregate_id=$1 AND event_type='invoices.invoice.submitted.v1')::int outbox,
      (SELECT count(*) FROM platform.operations WHERE aggregate_id=$1 AND operation_type='invoice_submission')::int operations`,[invoiceId]);
    expect(records.rows[0]).toEqual({legal:1,reviews:1,audits:1,outbox:1,operations:1});
    const mismatch=await submit(invoiceId,key,{...command,expectedVersion:999},loaded.headers.etag!); expect(mismatch.statusCode).toBe(409); expect(mismatch.json().code).toBe("IDEMPOTENCY_KEY_REUSE");
  });

  it("routes a repeated ready document to neutral duplicate review", async () => {
    const invoiceId=await readyInvoice(); const loaded=await context(invoiceId); const model=loaded.json();
    const command={expectedVersion:model.invoice.version,data:{evidenceVersionId:model.evidence.versionId,legalTextVersion:model.attestation.version,legalTextCommitment:model.attestation.commitment,attestationAccepted:true}};
    const result=await submit(invoiceId,randomUUID(),command,loaded.headers.etag!);
    expect(result.statusCode).toBe(202); expect(result.json()).toMatchObject({outcome:"duplicate_review_required",invoice:{state:"duplicate_review_required"},verificationReview:null,duplicateReview:{state:"pending"}});
  });

  it("conceals cross-tenant context and rejects stale versions without side effects", async () => {
    const invoiceId=await readyInvoice();
    const hidden=await app.inject({method:"GET",url:`${invoicesPath}/${invoiceId}/submission-context`,headers:{authorization:`Bearer sandbox:${sandboxIds.funderUserId}`}}); expect(hidden.statusCode).toBe(404);
    const loaded=await context(invoiceId); const model=loaded.json(); const command={expectedVersion:99,data:{evidenceVersionId:model.evidence.versionId,legalTextVersion:model.attestation.version,legalTextCommitment:model.attestation.commitment,attestationAccepted:true}};
    const stale=await submit(invoiceId,randomUUID(),command,loaded.headers.etag!); expect(stale.statusCode).toBe(409); expect(stale.json().code).toBe("INVOICE_VERSION_CONFLICT");
    expect((await pool.query("SELECT count(*)::int count FROM invoice.legal_acceptances WHERE invoice_id=$1",[invoiceId])).rows[0].count).toBe(0);
  });
});
