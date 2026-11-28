import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "scenarios",
          include: ["tests/scenarios/*.ts"],
          environment: "happy-dom",
          setupFiles: ["tests/store.setup.ts", "tests/scenarios.setup.ts"],
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "components",
          include: ["tests/components/*.test.tsx"],
          environment: "happy-dom",
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "e2e",
          include: ["tests/e2e/*.test.ts"],
          setupFiles: ["tests/e2e/setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
      {
        test: {
          name: "chat",
          include: ["tests/chat/*.test.ts"],
          setupFiles: ["tests/chat/setup.ts"],
          testTimeout: 30_000,
          hookTimeout: 30_000,
        },
      },
    ],
  },
});
