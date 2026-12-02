import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "scenarios",
          include: ["tests/scenarios/*.ts"],
          environment: "happy-dom",
          setupFiles: [
            "tests/target.setup.ts",
            "tests/store.setup.ts",
            "tests/scenarios.setup.ts",
          ],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        test: {
          name: "components",
          include: ["tests/components/*.test.tsx"],
          environment: "happy-dom",
          setupFiles: ["tests/target.setup.ts"],
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "e2e",
          include: ["tests/e2e/*.test.ts"],
          setupFiles: ["tests/target.setup.ts", "tests/e2e/setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
