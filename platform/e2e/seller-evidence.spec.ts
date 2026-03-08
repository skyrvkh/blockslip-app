import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

const organizationId = "10000000-0000-4000-8000-000000000001";

test("seller adds a private fictional invoice PDF through the browser", async ({ page, request }) => {
  const reference = `E2E-${Date.now()}`;
  const created = await request.post(`http://127.0.0.1:4000/v1/organizations/${organizationId}/invoices`, {
    headers: {
      authorization: "Bearer sandbox:20000000-0000-4000-8000-000000000001",
      "x-csrf-token": "sandbox-csrf",
      "idempotency-key": crypto.randomUUID(),
      "content-type": "application/json",
    },
    data: { data: { buyerId: "30000000-0000-4000-8000-000000000001", invoiceReference: reference, issueDate: "2030-01-01", dueDate: "2030-02-01", assetContract: "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", amountBaseUnits: "10000000000" } },
  });
  expect(created.status()).toBe(201);
  const invoiceId = (await created.json()).invoice.id as string;
  const fixture = Buffer.from("%PDF-1.7\nFictional Blockslips browser fixture\n%%EOF");
  expect(createHash("sha256").update(fixture).digest("hex")).toHaveLength(64);

  await page.goto(`/app/organizations/${organizationId}/seller/invoices/${invoiceId}/evidence`);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Invoice evidence" })).toBeVisible();
  await expect(page.getByText("No evidence added")).toBeVisible();
  await page.getByLabel("Choose simulated invoice PDF").setInputFiles({ name: "fictional-browser-invoice.pdf", mimeType: "application/pdf", buffer: fixture });
  await expect(page.getByText("Ready for verification")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("fictional-browser-invoice.pdf")).toBeVisible();
  await expect(page.getByText("ready", { exact: true }).last()).toBeVisible();
});
