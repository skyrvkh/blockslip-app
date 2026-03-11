import { defineConfig } from "vitest/config";
export default defineConfig({test:{environment:"jsdom",include:["**/*.test.tsx"],setupFiles:["./vitest.setup.ts"],pool:"threads",maxWorkers:2}});
