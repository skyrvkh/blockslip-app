import { describe, expect, it } from "vitest";
import { PrivateObjectStorage } from "./index.js";

describe("private object storage endpoints", () => {
  it("uses the public endpoint for time-limited browser authorizations", async () => {
    const storage = new PrivateObjectStorage({
      endpoint: "http://minio:9000",
      publicEndpoint: "http://127.0.0.1:59000",
      region: "us-east-1",
      accessKeyId: "sandbox",
      secretAccessKey: "sandbox-secret",
      bucket: "quarantine",
    });
    const authorization = await storage.authorizeUpload({
      key: "tenant/invoice/document.pdf",
      contentType: "application/pdf",
      contentLength: 128,
      sha256Hex: "a".repeat(64),
      expiresInSeconds: 300,
    });
    const url = new URL(authorization.url);
    expect(url.origin).toBe("http://127.0.0.1:59000");
    expect(url.pathname).toBe("/quarantine/tenant/invoice/document.pdf");
    expect(authorization.requiredHeaders).toMatchObject({
      "content-type": "application/pdf",
      "x-amz-server-side-encryption": "AES256",
    });
    const download = await storage.authorizeDownload("exports/fictional/audit.jsonl", 300);
    expect(new URL(download.url).origin).toBe("http://127.0.0.1:59000");
    expect(new URL(download.url).pathname).toBe("/quarantine/exports/fictional/audit.jsonl");
  });
});
