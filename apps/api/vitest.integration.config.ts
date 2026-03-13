import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@blockslips/domain": fileURLToPath(new URL("../../packages/domain/src/index.ts", import.meta.url)),
      "@blockslips/database": fileURLToPath(new URL("../../packages/database/src/index.ts", import.meta.url)),
      "@blockslips/logging": fileURLToPath(new URL("../../packages/logging/src/index.ts", import.meta.url)),
    },
  },
  test: {
    environment: "node",
    fileParallelism: false,
    include: ["test/**/*.test.ts"],
    maxWorkers: 1,
  },
});
