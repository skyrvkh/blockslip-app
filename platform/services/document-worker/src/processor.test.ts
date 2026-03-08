import { createHash } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import type { EvidenceDocumentRecord } from "@blockslips/database";
import { processNext } from "./processor.js";

const pdf = Buffer.from("%PDF-1.7\nfictional invoice\n%%EOF");
const base: EvidenceDocumentRecord = {
  id: "40000000-0000-4000-8000-000000000001",
  organizationId: "10000000-0000-4000-8000-000000000001",
  invoiceId: "50000000-0000-4000-8000-000000000001",
  evidenceSetId: "60000000-0000-4000-8000-000000000001",
  category: "invoice_pdf",
  displayName: "fictional-invoice.pdf",
  declaredMimeType: "application/pdf",
  declaredSizeBytes: pdf.byteLength,
  declaredSha256: createHash("sha256").update(pdf).digest(),
  objectBucket: "quarantine",
  objectKey: "opaque-key",
  status: "scanning",
  failureCode: null,
  uploadExpiresAt: new Date(Date.now() + 60_000),
};
const logger = { info: vi.fn(), warn: vi.fn() };

describe("document processor", () => {
  it("accepts an exact clean PDF without logging its content or object key", async () => {
    const finish = vi.fn();
    expect(await processNext({ leaseOne: async () => base, finish }, { read: async () => pdf }, logger)).toBe(true);
    expect(finish).toHaveBeenCalledWith(base.id, expect.objectContaining({ status: "ready", actualSize: pdf.byteLength }));
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("opaque-key");
    expect(JSON.stringify(logger.info.mock.calls)).not.toContain("fictional invoice");
  });

  it("rejects checksum mismatch and unsafe test content with neutral codes", async () => {
    const checksumFinish = vi.fn();
    await processNext({ leaseOne: async () => base, finish: checksumFinish }, { read: async () => Buffer.from("%PDF-bad") }, logger);
    expect(checksumFinish).toHaveBeenCalledWith(base.id, { status: "rejected", failureCode: "DOCUMENT_SIZE_MISMATCH" });

    const unsafe = Buffer.from("%PDF-1.7 EICAR-STANDARD-ANTIVIRUS-TEST-FILE");
    const unsafeDocument = { ...base, declaredSizeBytes: unsafe.byteLength, declaredSha256: createHash("sha256").update(unsafe).digest() };
    const unsafeFinish = vi.fn();
    await processNext({ leaseOne: async () => unsafeDocument, finish: unsafeFinish }, { read: async () => unsafe }, logger);
    expect(unsafeFinish).toHaveBeenCalledWith(base.id, { status: "rejected", failureCode: "DOCUMENT_REJECTED_UNSAFE" });
  });

  it("does nothing when the queue is empty", async () => {
    const finish = vi.fn();
    expect(await processNext({ leaseOne: async () => null, finish }, { read: async () => pdf }, logger)).toBe(false);
    expect(finish).not.toHaveBeenCalled();
  });
});
