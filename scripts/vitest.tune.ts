import { defineConfig } from "vitest/config";
export default defineConfig({ test: { include: ["scripts/tune.test.ts"], testTimeout: 600000 } });
