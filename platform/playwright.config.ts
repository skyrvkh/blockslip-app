import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./e2e",
  fullyParallel: false,
  retries: process.env.CI ? 2 : 0,
  reporter: process.env.CI ? [["line"], ["html", { open: "never" }]] : "line",
  use: {
    baseURL: "http://127.0.0.1:3000",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    video: "retain-on-failure",
  },
  webServer: [
    {
      command:
        "pnpm turbo run build --filter=@blockslips/api --filter=@blockslips/document-worker --filter=@blockslips/mock-compliance --filter=@blockslips/mock-anchor --filter=@blockslips/mock-webhook-sink --filter=@blockslips/anchor-worker --filter=@blockslips/webhook-worker --filter=@blockslips/export-worker --filter=@blockslips/reconciliation-worker --filter=@blockslips/reporting-worker --filter=@blockslips/pool-worker && pnpm --parallel --filter @blockslips/api --filter @blockslips/document-worker --filter @blockslips/funding-worker --filter @blockslips/repayment-worker --filter @blockslips/mock-compliance --filter @blockslips/mock-anchor --filter @blockslips/mock-webhook-sink --filter @blockslips/anchor-worker --filter @blockslips/webhook-worker --filter @blockslips/export-worker --filter @blockslips/reconciliation-worker --filter @blockslips/reporting-worker --filter @blockslips/pool-worker dev",
      url: "http://127.0.0.1:4000/health/live",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
    {
      command:
        "pnpm --filter @blockslips/web build && pnpm --filter @blockslips/web start",
      url: "http://127.0.0.1:3000",
      reuseExistingServer: !process.env.CI,
      timeout: 120_000,
      stdout: "pipe",
      stderr: "pipe",
    },
  ],
});
