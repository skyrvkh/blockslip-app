import { createHash } from "node:crypto";
import { expect, test } from "@playwright/test";

const organizationId = "10000000-0000-4000-8000-000000000001";
const verifierOrganizationId = "10000000-0000-4000-8000-000000000003";
const funderOrganizationId = "10000000-0000-4000-8000-000000000002";
const buyerOrganizationId = "10000000-0000-4000-8000-000000000004";

test("seller, verifier, funder, and buyer complete the canonical financing lifecycle", async ({
  page,
  request,
}) => {
  test.setTimeout(120_000);
  const reference = `E2E-${Date.now()}`;
  const created = await request.post(
    `http://127.0.0.1:4000/v1/organizations/${organizationId}/invoices`,
    {
      headers: {
        authorization: "Bearer sandbox:20000000-0000-4000-8000-000000000001",
        "x-csrf-token": "sandbox-csrf",
        "idempotency-key": crypto.randomUUID(),
        "content-type": "application/json",
      },
      data: {
        data: {
          buyerId: "30000000-0000-4000-8000-000000000001",
          invoiceReference: reference,
          issueDate: "2030-01-01",
          dueDate: "2030-02-01",
          assetContract:
            "CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA",
          amountBaseUnits: "10000000000",
        },
      },
    },
  );
  expect(created.status()).toBe(201);
  const invoiceId = (await created.json()).invoice.id as string;
  const fixture = Buffer.from(
    `%PDF-1.7\nFictional Blockslips browser fixture ${reference}\n%%EOF`,
  );
  expect(createHash("sha256").update(fixture).digest("hex")).toHaveLength(64);

  await page.goto(
    `/app/organizations/${organizationId}/seller/invoices/${invoiceId}/evidence`,
  );
  await page.waitForLoadState("networkidle");
  await expect(
    page.getByRole("heading", { name: "Invoice evidence" }),
  ).toBeVisible();
  await expect(page.getByText("No evidence added")).toBeVisible();
  await page
    .getByLabel("Choose simulated invoice PDF")
    .setInputFiles({
      name: "fictional-browser-invoice.pdf",
      mimeType: "application/pdf",
      buffer: fixture,
    });
  await expect(page.getByText("Ready for verification")).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByText("fictional-browser-invoice.pdf")).toBeVisible();
  await expect(page.getByText("ready", { exact: true }).last()).toBeVisible();
  await page.getByRole("link", { name: "Review and submit invoice" }).click();
  await expect(
    page.getByRole("heading", { name: "Review and submit invoice" }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Record legacy fixture submission" }),
  ).toBeDisabled();
  await page
    .getByRole("checkbox", {
      name: /I accept this fictional Testnet seller attestation/,
    })
    .check();
  await page
    .getByRole("button", { name: "Record legacy fixture submission" })
    .click();
  await expect(
    page.getByRole("heading", { name: `Invoice ${reference}` }),
  ).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".page-header .state")).toHaveText("Submitted");
  await page.goto(
    `/app/organizations/${verifierOrganizationId}/verifier/reviews`,
  );
  await expect(
    page.getByRole("heading", { name: "Verification review queue" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: `Review ${reference}` })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: `Verify invoice ${reference}` }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Claim review" }).click();
  await expect(
    page.getByRole("button", { name: "Record decision" }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Record decision" }).click();
  await expect(page.getByRole("status")).toContainText("verified");
  await page.goto(
    `/app/organizations/${organizationId}/seller/invoices/${invoiceId}`,
  );
  await expect(page.locator(".page-header .state")).toHaveText("Verified");
  await page.goto(
    `/app/organizations/${funderOrganizationId}/funder/opportunities`,
  );
  await expect(
    page.getByRole("heading", { name: "Verified invoice opportunities" }),
  ).toBeVisible();
  await page
    .getByRole("link", { name: `Review opportunity ${reference}` })
    .first()
    .click();
  await expect(
    page.getByRole("heading", { name: "Structure financing offer" }),
  ).toBeVisible();
  await expect(page.getByLabel("Advance amount")).toHaveValue("8000000000");
  await expect(page.getByLabel("Funder repayment")).toHaveValue("9000000000");
  await expect(page.getByLabel("Platform fee")).toHaveValue("200000000");
  await expect(page.getByText("80.0000000 USDC")).toBeVisible();
  await page
    .getByRole("checkbox", {
      name: /I accept the fictional Testnet financing disclosure/,
    })
    .check();
  await page.getByRole("button", { name: "Create financing offer" }).click();
  await expect(page.getByRole("status")).toContainText(
    "available to the seller",
  );
  await page.goto(
    `/app/organizations/${organizationId}/seller/invoices/${invoiceId}`,
  );
  await expect(page.locator(".page-header .state")).toHaveText(
    "Offer received",
  );
  await page.getByRole("link", { name: "Compare financing offers" }).click();
  await expect(
    page.getByRole("heading", { name: "Compare financing offers" }),
  ).toBeVisible();
  await expect(page.getByText("800.0000000 USDC")).toBeVisible();
  await page.getByRole("radio", { name: "Select offer" }).check();
  await page
    .getByRole("checkbox", { name: /I accept the selected terms/ })
    .check();
  await page.getByRole("button", { name: "Accept selected offer" }).click();
  await expect(page.getByRole("status")).toContainText("exposure reservation");
  await page.getByRole("link", { name: "Back to invoice" }).click();
  await expect(page.locator(".page-header .state")).toHaveText(
    "Offer accepted",
  );
  await page.goto(
    `/app/organizations/${funderOrganizationId}/funder/funding/${invoiceId}`,
  );
  await expect(
    page.getByRole("heading", { name: "Fund and release advance" }),
  ).toBeVisible();
  await expect(page.getByText("800.0000000 USDC")).toBeVisible();
  await expect(page.getByText("fund_and_advance")).toBeVisible();
  await page.getByRole("checkbox", { name: /I acknowledge/ }).check();
  await page.getByRole("button", { name: "Prepare transaction" }).click();
  await expect(page.getByText("prepared", { exact: true })).toBeVisible();
  await page
    .getByRole("checkbox", {
      name: /I authorize this exact fictional Testnet transaction/,
    })
    .check();
  await page.getByRole("button", { name: "Authorize and submit" }).click();
  await expect(page.getByText("reconciled", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await expect(page.getByRole("status")).toContainText(
    "confirmed, indexed, and reconciled",
  );
  await page.goto(
    `/app/organizations/${organizationId}/seller/invoices/${invoiceId}`,
  );
  await expect(page.locator(".page-header .state")).toHaveText("Advanced");
  await page.goto(
    `/app/organizations/${buyerOrganizationId}/buyer/repayments/${invoiceId}`,
  );
  await expect(
    page.getByRole("heading", { name: "Repay financed invoice" }),
  ).toBeVisible();
  await expect(page.getByLabel("Repayment amount")).toHaveValue("1000.0000000");
  const preview = page.getByRole("region", { name: "Exact allocation preview" });
  await expect(preview.getByText("800.0000000 USDC")).toBeVisible();
  await expect(preview.getByText("100.0000000 USDC")).toBeVisible();
  await expect(preview.getByText("20.0000000 USDC")).toBeVisible();
  await expect(preview.getByText("80.0000000 USDC")).toBeVisible();
  await page.getByRole("checkbox", { name: /I acknowledge/ }).check();
  await page.getByRole("button", { name: "Prepare repayment" }).click();
  await expect(page.getByText("prepared", { exact: true })).toBeVisible();
  await page
    .getByRole("checkbox", {
      name: /I authorize this exact fictional Testnet repayment/,
    })
    .check();
  await page
    .getByRole("button", { name: "Authorize and submit repayment" })
    .click();
  await expect(page.getByText("settled", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  const settlement = page.getByRole("status");
  await expect(settlement).toContainText("900.0000000 USDC");
  await expect(settlement).toContainText("20.0000000 USDC");
  await expect(settlement).toContainText("80.0000000 USDC");
  await page.goto(
    `/app/organizations/${organizationId}/seller/invoices/${invoiceId}`,
  );
  await expect(page.locator(".page-header .state")).toHaveText("Settled");
  await page.goto(`/app/organizations/${organizationId}/seller/portfolio`);
  await expect(page.getByRole("heading", { name: "Seller receivables" })).toBeVisible();
  const sellerRow = page.getByRole("row", { name: new RegExp(reference) });
  await expect(sellerRow).toContainText("1000.0000000");
  await expect(sellerRow).toContainText("800.0000000");
  await expect(sellerRow).toContainText("80.0000000");
  await page.goto(`/app/organizations/${funderOrganizationId}/funder/portfolio`);
  await expect(page.getByRole("heading", { name: "Funder portfolio" })).toBeVisible();
  const funderRow = page.getByRole("row", { name: new RegExp(reference) });
  await expect(funderRow).toContainText("900.0000000");
  await expect(funderRow).toContainText("100.0000000");
  await expect(funderRow).toContainText("0.0000000");
});
