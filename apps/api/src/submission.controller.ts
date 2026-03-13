import { createHash } from "node:crypto";
import {
  Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, HttpException,
  Inject, NotFoundException, Param, Post, Req, Res, UnprocessableEntityException, UseGuards,
} from "@nestjs/common";
import {
  sandboxSellerAttestation, sandboxSellerAttestationCommitment, SubmissionError, SubmissionRepository,
} from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { SubmitInvoiceDto } from "./submission.dto.js";

@Controller("v1/organizations/:organizationId/invoices/:invoiceId")
@UseGuards(SandboxAuthGuard)
export class SubmissionController {
  private readonly submissions: SubmissionRepository;
  public constructor(@Inject(DatabaseProvider) database: DatabaseProvider) { this.submissions = new SubmissionRepository(database.pool); }

  @Get("submission-context")
  public async context(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ): Promise<object> {
    if (!request.session!.permissions.includes("invoice.read")) throw new ForbiddenException({ code: "INVOICE_SUBMIT_FORBIDDEN" });
    const context = await this.submissions.context(organizationId, invoiceId);
    if (!context) throw new NotFoundException({ code: "INVOICE_NOT_FOUND" });
    const enabled = request.session!.permissions.includes("invoice.submit") && context.blockers.length === 0;
    response.header("cache-control", "private, no-store"); response.header("etag", context.etag);
    return {
      invoice: context.invoice, buyer: context.buyer,
      evidence: { ...context.evidence, documents: context.evidence.documents.map((document) => ({
        id: document.id, category: document.category, displayName: document.displayName,
        sizeBytes: document.sizeBytes, scanStatus: document.scanStatus, uploadedAt: document.uploadedAt,
        previewAvailable: document.previewAvailable,
      })) },
      eligibility: context.eligibility,
      publicChainDisclosure: {
        fields: ["seller_address","verifier_address","asset_contract","invoice_amount","due_timestamp","document_commitment","metadata_commitment"],
        permanenceNotice: "These values and commitments may remain visible on the public Stellar network permanently. The invoice document and legal names are not published.",
      },
      attestation: { ...sandboxSellerAttestation, commitment: sandboxSellerAttestationCommitment, requiresAuthorizedSigner: false },
      blockers: context.blockers,
      permittedActions: {
        submit: { enabled, disabledReason: enabled ? null : context.blockers[0]?.message ?? "You do not have permission to submit this invoice." },
        editEvidenceRoute: `/app/organizations/${organizationId}/seller/invoices/${invoiceId}/evidence`,
        invoiceRoute: `/app/organizations/${organizationId}/seller/invoices/${invoiceId}`,
      },
      idempotency: { required: true, retentionHours: 24 }, contextExpiresAt: new Date(Date.now()+15*60_000).toISOString(),
    };
  }

  @Post("submissions")
  @HttpCode(202)
  public async submit(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: SubmitInvoiceDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ): Promise<object> {
    if (!request.session!.permissions.includes("invoice.submit")) throw new ForbiddenException({ code: "INVOICE_SUBMIT_FORBIDDEN" });
    if (!idempotencyKey) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (!ifMatch) throw new HttpException({ code: "IF_MATCH_REQUIRED" }, 428);
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
    try {
      const result = await this.submissions.submit({ organizationId,invoiceId,actorUserId:request.session!.userId,
        expectedVersion:command.expectedVersion,evidenceVersionId:command.data.evidenceVersionId,
        legalTextVersion:command.data.legalTextVersion,legalTextCommitment:command.data.legalTextCommitment,
        attestationAccepted:command.data.attestationAccepted,ifMatch,idempotencyKey,
        requestHash:createHash("sha256").update(JSON.stringify(command)).digest(),correlationId });
      response.header("location", result.invoice.route); response.header("idempotency-replayed", result.replayed?"true":"false");
      const { replayed: _replayed, ...contract } = result; return contract;
    } catch (error) {
      if (!(error instanceof SubmissionError)) throw error;
      if (error.code === "INVOICE_NOT_FOUND") throw new NotFoundException({ code:error.code });
      if (["INVOICE_VERSION_CONFLICT","INVOICE_STATE_CONFLICT","EVIDENCE_VERSION_CONFLICT","IDEMPOTENCY_KEY_REUSE","IDEMPOTENCY_IN_PROGRESS","CHAIN_EXECUTION_REQUIRED"].includes(error.code)) throw new ConflictException({ code:error.code });
      if (error.code === "ATTESTATION_REQUIRED") throw new UnprocessableEntityException({ code:error.code });
      if (error.code === "SUBMISSION_BLOCKED") throw new UnprocessableEntityException({ code:error.code, blockers:error.blockers });
      throw error;
    }
  }
}
