import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/scenarios/*.ts"],
    environment: "happy-dom",
    setupFiles: ["tests/store.setup.ts", "tests/scenarios.setup.ts"],
    testTimeout: 30_000,
  },
});
