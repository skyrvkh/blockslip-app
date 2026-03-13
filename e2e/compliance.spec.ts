import { expect, test } from "@playwright/test";

const complianceOrganizationId = "10000000-0000-4000-8000-000000000006";

test("compliance officer records and resolves a deterministic fictional screening case", async ({ page }) => {
  test.setTimeout(60_000);
  await page.goto(`/app/organizations/${complianceOrganizationId}/compliance/counterparties`);
  await expect(page.getByRole("heading", { name: "Counterparties and cases" })).toBeVisible();
  await page.getByRole("link", { name: "Harborlight Studio (Fictional)" }).first().click();
  await expect(page.getByRole("heading", { name: "Harborlight Studio (Fictional)" })).toBeVisible();

  if (await page.getByRole("button", { name: "Resolve compliance case" }).isVisible()) {
    await page.getByRole("checkbox", { name: /fictional sandbox case decision/ }).check();
    await page.getByRole("button", { name: "Resolve compliance case" }).click();
    await expect(page.getByRole("status")).toContainText("Case resolved");
    await expect(page.getByRole("button", { name: "Run mock screening" })).toBeVisible();
  }

  await page.getByLabel("Screening fixture").selectOption("review");
  await page.getByRole("checkbox", { name: /mock result is not real KYB/ }).check();
  await page.getByRole("button", { name: "Run mock screening" }).click();
  await expect(page.getByRole("status")).toContainText("review case opened");
  await expect(page.getByRole("button", { name: "Resolve compliance case" })).toBeVisible();
  await page.getByRole("checkbox", { name: /fictional sandbox case decision/ }).check();
  await page.getByRole("button", { name: "Resolve compliance case" }).click();
  await expect(page.getByRole("status")).toContainText("false positive");
  await page.reload();
  await expect(page.locator(".page-header .state")).toHaveText("approved");
  await expect(page.getByText("MANUAL_REVIEW_SCENARIO").first()).toBeVisible();
});
