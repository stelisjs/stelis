import { defineConfig } from "vitest/config";

// Tests live in a `tests/` folder beside the module they cover.
//   unit        — no I/O, runs anywhere
//   integration — `*.integration.test.ts`, requires the docker-compose Postgres
//                 (`docker compose up -d`)
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["src/**/tests/**/*.test.ts"],
          exclude: ["src/**/tests/**/*.integration.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["src/**/tests/**/*.integration.test.ts"],
        },
      },
    ],
  },
});
