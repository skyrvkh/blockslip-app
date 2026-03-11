import { expect, test } from "@playwright/test";
const funderOrganizationId = "10000000-0000-4000-8000-000000000002";
const operationsOrganizationId = "10000000-0000-4000-8000-000000000007";

test("qualified funder and operator control the fictional liquidity pool", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto(`/app/organizations/${funderOrganizationId}/funder/pools`);
  await expect(page.getByRole("heading", { name: "Liquidity pools" })).toBeVisible();
  await expect(page.getByText("Blockslips Community Receivables Pool")).toBeVisible();
  await page.getByRole("checkbox", { name: /fictional participants/ }).check();
  await page.getByLabel("USDC amount").fill("11.11");
  await page.getByRole("button", { name: "Deposit Testnet USDC" }).click();
  await expect(page.getByRole("status")).toContainText("Command recorded");
  await page.getByRole("button", { name: "Refresh pool evidence" }).click();
  await expect(page.getByRole("heading", { name: "Manage pool position" })).toBeVisible();
  await page.getByRole("checkbox", { name: /fictional participants/ }).check();
  await page.getByLabel("Shares").first().fill("1.0000000");
  await page.getByRole("button", { name: "Queue withdrawal" }).click();
  await expect(page.getByRole("status")).toContainText("Command recorded");

  await page.goto(`/app/organizations/${operationsOrganizationId}/operations/pools`);
  await expect(page.getByRole("heading", { name: "Pool operations", level: 1 })).toBeVisible();
  await page.getByRole("checkbox", { name: /source evidence/ }).check();
  await page.getByRole("button", { name: "Publish valuation" }).click();
  await expect(page.getByRole("status")).toContainText("immutable audit");
});
