import { defineConfig } from "vitest/config";

const scenarios = (ui: string) => ({
  test: {
    name: `${ui}-scenarios`,
    include: [`tests/scenarios/${ui}/*.ts`],
    setupFiles: [`tests/${ui}.store.setup.ts`, "tests/scenarios.setup.ts"],
  },
});

const pageScenarios = (ui: string) => ({
  test: {
    name: `${ui}-page-scenarios`,
    include: [`tests/scenarios/${ui}/*.ts`],
    setupFiles: [`tests/e2e/${ui}.setup.ts`, "tests/scenarios.setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

export default defineConfig({
  test: {
    projects: [
      scenarios("studio"),
      scenarios("showroom"),
      pageScenarios("studio"),
      pageScenarios("showroom"),
    ],
  },
});
