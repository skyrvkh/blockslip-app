import { createHash } from "node:crypto";
import type { EvidenceDocumentRecord, EvidenceRepository } from "@blockslips/database";
import type { PrivateObjectStorage } from "@blockslips/documents";

type EvidenceQueue = Pick<EvidenceRepository, "leaseOne" | "finish">;
type ObjectReader = Pick<PrivateObjectStorage, "read">;
type SafeLogger = { info(fields: Record<string, unknown>, message: string): void; warn(fields: Record<string, unknown>, message: string): void };

const maximumBytes = 20 * 1024 * 1024;
const eicarMarker = "EICAR-STANDARD-ANTIVIRUS-TEST-FILE";

function rejection(document: EvidenceDocumentRecord, bytes: Uint8Array): string | null {
  if (bytes.byteLength === 0 || bytes.byteLength > maximumBytes || bytes.byteLength !== document.declaredSizeBytes) {
    return "DOCUMENT_SIZE_MISMATCH";
  }
  const digest = createHash("sha256").update(bytes).digest();
  if (!digest.equals(document.declaredSha256)) return "DOCUMENT_CHECKSUM_MISMATCH";
  if (document.declaredMimeType !== "application/pdf" || Buffer.from(bytes.subarray(0, 5)).toString("ascii") !== "%PDF-") {
    return "DOCUMENT_TYPE_MISMATCH";
  }
  if (Buffer.from(bytes).includes(Buffer.from(eicarMarker))) return "DOCUMENT_REJECTED_UNSAFE";
  return null;
}

export async function processNext(queue: EvidenceQueue, objects: ObjectReader, logger: SafeLogger): Promise<boolean> {
  const document = await queue.leaseOne();
  if (!document) return false;
  logger.info({ documentId: document.id, status: "scanning" }, "evidence processing started");
  try {
    const bytes = await objects.read(document.objectKey);
    const failureCode = rejection(document, bytes);
    if (failureCode) {
      await queue.finish(document.id, { status: "rejected", failureCode });
      logger.warn({ documentId: document.id, status: "rejected", failureCode }, "evidence processing rejected");
      return true;
    }
    const hash = createHash("sha256").update(bytes).digest();
    await queue.finish(document.id, { status: "ready", actualSize: bytes.byteLength, hash });
    logger.info({ documentId: document.id, status: "ready" }, "evidence processing completed");
    return true;
  } catch (error) {
    const failureCode = "DOCUMENT_PROCESSING_DEPENDENCY_FAILED";
    await queue.finish(document.id, { status: "rejected", failureCode });
    logger.warn(
      { documentId: document.id, status: "rejected", failureCode, errorType: error instanceof Error ? error.name : "UnknownError" },
      "evidence processing dependency failed",
    );
    return true;
  }
}
