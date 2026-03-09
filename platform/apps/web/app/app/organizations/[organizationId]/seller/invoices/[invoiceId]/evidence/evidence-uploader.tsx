"use client";

import { useRef, useState } from "react";
import type { EvidenceContext } from "@/lib/types";

type UploadState = "idle" | "hashing" | "uploading" | "processing" | "ready" | "failed";
type UploadAuthorization = { document: { id: string }; upload: { url: string; requiredHeaders: Record<string, string> } };

const messages: Record<string, string> = {
  DOCUMENT_SIZE_MISMATCH: "The uploaded file size did not match the selected file.",
  DOCUMENT_CHECKSUM_MISMATCH: "The uploaded file could not be verified. Select it again.",
  DOCUMENT_TYPE_MISMATCH: "The file contents are not a supported PDF.",
  DOCUMENT_REJECTED_UNSAFE: "The file did not pass the safety scan.",
  DOCUMENT_PROCESSING_DEPENDENCY_FAILED: "Scanning is temporarily unavailable. Try again later.",
};

async function sha256Hex(file: File): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return [...new Uint8Array(digest)].map((value) => value.toString(16).padStart(2, "0")).join("");
}

function directUpload(url: string, headers: Record<string, string>, file: File, progress: (value: number) => void): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open("PUT", url);
    Object.entries(headers).forEach(([name, value]) => request.setRequestHeader(name, value));
    request.upload.onprogress = (event) => { if (event.lengthComputable) progress(Math.round((event.loaded / event.total) * 100)); };
    request.onload = () => request.status >= 200 && request.status < 300 ? resolve() : reject(new Error("OBJECT_UPLOAD_FAILED"));
    request.onerror = () => reject(new Error("OBJECT_UPLOAD_FAILED"));
    request.send(file);
  });
}

export function EvidenceUploader({ organizationId, context }: { organizationId: string; context: EvidenceContext }) {
  const [files, setFiles] = useState(context.evidence.files);
  const [state, setState] = useState<UploadState>("idle");
  const [progress, setProgress] = useState(0);
  const [readyToReview, setReadyToReview] = useState(context.invoice.state === "ready_to_submit");
  const [error, setError] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const canUpload = context.permittedActions.upload.enabled;

  async function selectFile(file: File | undefined): Promise<void> {
    if (!file) return;
    setError(null);
    if (file.type !== "application/pdf") { setError("Select a PDF file."); return; }
    if (file.size < 1 || file.size > context.policy.maxSizeBytes) { setError("Select a PDF no larger than 20 MiB."); return; }
    try {
      setState("hashing");
      const checksum = await sha256Hex(file);
      const base = `/api/backend/v1/organizations/${organizationId}/invoices/${context.invoice.id}/evidence`;
      const intent = await fetch(`${base}/upload-intents`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-csrf-token": "sandbox-csrf", "idempotency-key": crypto.randomUUID(), "x-organization-id": organizationId },
        body: JSON.stringify({ expectedInvoiceVersion: context.invoice.version, data: { evidenceVersion: context.evidence.version, category: "invoice_pdf", displayName: file.name, declaredMimeType: file.type, declaredSizeBytes: file.size, sha256Hex: checksum } }),
      });
      const authorization = await intent.json() as UploadAuthorization & { code?: string };
      if (!intent.ok) throw new Error(authorization.code ?? "UPLOAD_INTENT_FAILED");
      setState("uploading");
      await directUpload(authorization.upload.url, authorization.upload.requiredHeaders, file, setProgress);
      setState("processing");
      const complete = await fetch(`${base}/documents/${authorization.document.id}/complete`, { method: "POST", headers: { "x-csrf-token": "sandbox-csrf", "x-organization-id": organizationId } });
      if (!complete.ok) throw new Error("UPLOAD_COMPLETION_FAILED");
      await pollUntilProcessed(base, authorization.document.id);
    } catch (cause) {
      setState("failed");
      setError(cause instanceof Error && messages[cause.message] ? messages[cause.message]! : "The document could not be uploaded. Your invoice is unchanged; try again safely.");
    }
  }

  async function pollUntilProcessed(base: string, documentId: string): Promise<void> {
    for (let attempt = 0; attempt < 20; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 500));
      const response = await fetch(`${base}/context`, { cache: "no-store", headers: { "x-organization-id": organizationId } });
      if (!response.ok) continue;
      const next = await response.json() as EvidenceContext;
      setFiles(next.evidence.files);
      setReadyToReview(next.invoice.state === "ready_to_submit");
      const document = next.evidence.files.find((item) => item.id === documentId);
      if (document?.status === "ready" && next.invoice.state === "ready_to_submit") { setState("ready"); setProgress(100); return; }
      if (document?.status === "rejected") throw new Error(document.failureCode ?? "DOCUMENT_REJECTED");
    }
    throw new Error("DOCUMENT_PROCESSING_TIMEOUT");
  }

  const busy = ["hashing", "uploading", "processing"].includes(state);
  return <div className="form-grid">
    <section className="panel" aria-labelledby="upload-heading">
      <h2 id="upload-heading">Required invoice PDF</h2>
      <p className="muted">PDF only, up to 20 MiB. Use fictional information in this sandbox.</p>
      {error && <div className="error-summary" role="alert"><strong>Upload not completed</strong><p>{error}</p></div>}
      <div className={`dropzone ${busy ? "is-busy" : ""}`}>
        <input ref={input} className="sr-only" id="evidence-file" type="file" accept="application/pdf,.pdf" disabled={!canUpload || busy} onChange={(event) => void selectFile(event.target.files?.[0])} />
        <label className="button secondary" htmlFor="evidence-file">{busy ? "Processing file…" : "Choose simulated invoice PDF"}</label>
        {!canUpload && <p>{context.permittedActions.upload.disabledReason}</p>}
        {state !== "idle" && <div className="progress-wrap" aria-live="polite"><span>{state === "hashing" ? "Verifying locally" : state === "uploading" ? `Uploading ${progress}%` : state === "processing" ? "Safety scan in progress" : state === "ready" ? "Ready for verification" : "Upload failed"}</span><progress max={100} value={state === "hashing" ? undefined : progress}>{progress}%</progress></div>}
      </div>
      <h3>Evidence files</h3>
      {files.length === 0 ? <div className="empty compact"><strong>No evidence added</strong><p className="muted">Add the required fictional invoice PDF to continue.</p></div> : <ul className="file-list">{files.map((file) => <li key={file.id}><div><strong>{file.displayName}</strong><span className="muted">{file.category.replaceAll("_", " ")} · {(file.size / 1024).toFixed(1)} KiB</span></div><span className={`state ${file.status === "ready" ? "success" : file.status === "rejected" ? "danger" : ""}`}>{file.status}</span></li>)}</ul>}
      {readyToReview && <div className="next-action"><a className="button" href={`/app/organizations/${organizationId}/seller/invoices/${context.invoice.id}/review`}>Review and submit invoice</a></div>}
    </section>
    <aside className="panel"><span className="badge">Private by design</span><h2>What is recorded</h2><dl><dt>Private storage</dt><dd>The PDF is encrypted in quarantine and scanned before use.</dd><dt>Application record</dt><dd>Safe file metadata and processing status.</dd><dt>On-chain later</dt><dd>A salted commitment—not the document, storage path, or raw hash.</dd></dl></aside>
  </div>;
}
