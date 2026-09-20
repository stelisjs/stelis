import { defineConfig } from "vitest/config";

// Tests live in a `tests/` folder beside the module they cover: under `src`, and
// under `dashboard`, which ships as source rather than as compiled output.
//   unit          no I/O, runs anywhere
//   integration   `*.integration.test.ts`, requires the docker-compose Postgres
//                 (`docker compose up -d`)
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: [
            "{src,dashboard}/**/tests/**/*.test.{ts,tsx}",
            "../plugins/**/tests/**/*.test.ts",
          ],
          exclude: ["{src,dashboard}/**/tests/**/*.integration.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["{src,dashboard}/**/tests/**/*.integration.test.{ts,tsx}"],
          // A test here creates a schema, boots a server and spawns commands that
          // shell out to git, several suites at a time, and one suite packs the
          // package and installs it twice. A flow that takes eight seconds alone
          // takes far longer beside that, so the allowance is for the loaded run
          // rather than the quiet one.
          testTimeout: 45_000,
          // And the same work happens in a `beforeAll`: a database to create, a
          // fixture checkout or two to build.
          hookTimeout: 45_000,
        },
      },
    ],
  },
});
