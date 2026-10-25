import { defineConfig } from "vitest/config";

const page = (name: string) => ({
  test: {
    name,
    include: [`tests/e2e/${name}.test.ts`],
    setupFiles: [`tests/e2e/${name}.setup.ts`],
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts"],
          exclude: ["tests/e2e/**"],
          setupFiles: ["tests/setup.ts"],
        },
      },
      page("shop"),
      page("studio"),
      page("showroom"),
    ],
  },
});
