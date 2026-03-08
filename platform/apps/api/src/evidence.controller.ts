import { createHash } from "node:crypto";
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  HttpException,
  Inject,
  NotFoundException,
  Param,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { EvidenceRepository } from "@blockslips/database";
import { type AuthenticatedRequest, SandboxAuthGuard } from "./auth.js";
import { DatabaseProvider } from "./database.provider.js";
import { CreateEvidenceUploadDto } from "./evidence.dto.js";
import { ObjectStorageProvider } from "./object-storage.provider.js";

@Controller("v1/organizations/:organizationId/invoices/:invoiceId/evidence")
@UseGuards(SandboxAuthGuard)
export class EvidenceController {
  private readonly evidence: EvidenceRepository;

  public constructor(
    @Inject(DatabaseProvider) database: DatabaseProvider,
    @Inject(ObjectStorageProvider) private readonly objects: ObjectStorageProvider,
  ) {
    this.evidence = new EvidenceRepository(database.pool);
  }

  @Get("context")
  public async context(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ): Promise<object> {
    this.requirePermission(request, "invoice.read");
    const context = await this.evidence.context(organizationId, invoiceId);
    if (!context) throw new NotFoundException({ code: "INVOICE_NOT_FOUND" });
    response.header("cache-control", "private, no-store");
    return {
      ...context,
      policy: {
        allowedCategories: ["invoice_pdf", "purchase_order", "delivery_evidence", "contract", "other"],
        allowedMimeTypes: ["application/pdf"],
        maxSizeBytes: 20 * 1024 * 1024,
        requiredCategory: "invoice_pdf",
        fictionalDocumentsOnly: true,
      },
      permittedActions: {
        upload: { enabled: context.invoice.state === "draft", disabledReason: context.invoice.state === "draft" ? null : "Invoice is no longer editable" },
      },
    };
  }

  @Post("upload-intents")
  @HttpCode(201)
  public async createUploadIntent(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Req() request: AuthenticatedRequest,
    @Body() command: CreateEvidenceUploadDto,
    @Headers("idempotency-key") idempotencyKey: string | undefined,
    @Headers("x-csrf-token") csrf: string | undefined,
    @Headers("x-correlation-id") correlationId: string,
    @Res({ passthrough: true }) response: { header(name: string, value: string): void },
  ): Promise<object> {
    this.requirePermission(request, "invoice.evidence.upload");
    if (!idempotencyKey) throw new HttpException({ code: "IDEMPOTENCY_KEY_REQUIRED" }, 428);
    if (idempotencyKey.length > 160) throw new BadRequestException({ code: "IDEMPOTENCY_KEY_INVALID" });
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
    if (command.data.evidenceVersion !== 1) throw new ConflictException({ code: "EVIDENCE_VERSION_CONFLICT" });
    if (command.data.declaredMimeType !== "application/pdf") throw new BadRequestException({ code: "DOCUMENT_TYPE_NOT_ALLOWED" });
    const expiresAt = new Date(Date.now() + 10 * 60_000);
    try {
      const result = await this.evidence.createPending({
        organizationId,
        invoiceId,
        actorUserId: request.session!.userId,
        expectedInvoiceVersion: command.expectedInvoiceVersion,
        category: command.data.category,
        displayName: command.data.displayName,
        declaredMimeType: command.data.declaredMimeType,
        declaredSizeBytes: command.data.declaredSizeBytes,
        sha256Hex: command.data.sha256Hex.toLowerCase(),
        bucket: this.objects.storage.bucket,
        expiresAt,
        correlationId,
        idempotencyKey,
        requestHash: createHash("sha256").update(JSON.stringify(command)).digest(),
      });
      const upload = await this.objects.storage.authorizeUpload({
        key: result.document.objectKey,
        contentType: result.document.declaredMimeType,
        contentLength: result.document.declaredSizeBytes,
        sha256Hex: result.document.declaredSha256.toString("hex"),
        expiresInSeconds: Math.max(1, Math.floor((result.document.uploadExpiresAt.getTime() - Date.now()) / 1000)),
      });
      response.header("idempotent-replay", result.replayed ? "true" : "false");
      return {
        document: {
          id: result.document.id,
          category: result.document.category,
          displayName: result.document.displayName,
          status: result.document.status,
        },
        upload: { ...upload, expiresAt: result.document.uploadExpiresAt.toISOString() },
      };
    } catch (error) {
      if (error instanceof Error && error.message === "INVOICE_NOT_FOUND") throw new NotFoundException({ code: error.message });
      if (error instanceof Error && ["EVIDENCE_VERSION_CONFLICT", "IDEMPOTENCY_KEY_REUSE"].includes(error.message)) {
        throw new ConflictException({ code: error.message });
      }
      throw error;
    }
  }

  @Post("documents/:documentId/complete")
  @HttpCode(202)
  public async completeUpload(
    @Param("organizationId") organizationId: string,
    @Param("invoiceId") invoiceId: string,
    @Param("documentId") documentId: string,
    @Req() request: AuthenticatedRequest,
    @Headers("x-csrf-token") csrf: string | undefined,
  ): Promise<object> {
    this.requirePermission(request, "invoice.evidence.upload");
    if (csrf !== "sandbox-csrf") throw new ForbiddenException({ code: "CSRF_INVALID" });
    const document = await this.evidence.pendingForTenant(organizationId, invoiceId, documentId);
    if (!document) throw new NotFoundException({ code: "EVIDENCE_DOCUMENT_NOT_FOUND" });
    if (document.uploadExpiresAt.getTime() <= Date.now()) throw new ConflictException({ code: "UPLOAD_INTENT_EXPIRED" });
    try {
      await this.objects.storage.inspect(document.objectKey);
    } catch {
      throw new ConflictException({ code: "UPLOAD_NOT_FOUND" });
    }
    if (!(await this.evidence.markUploaded(organizationId, invoiceId, documentId))) {
      throw new ConflictException({ code: "UPLOAD_STATE_CONFLICT" });
    }
    return { document: { id: documentId, status: "uploaded" }, processing: { state: "queued" } };
  }

  private requirePermission(request: AuthenticatedRequest, permission: string): void {
    if (!request.session!.permissions.includes(permission)) throw new ForbiddenException({ code: "EVIDENCE_FORBIDDEN" });
  }
}
