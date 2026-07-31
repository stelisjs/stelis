import { defineConfig } from "vitest/config";

// Tests live in a `tests/` folder beside the module they cover — under `src`, and
// under `dashboard`, which ships as source rather than as compiled output.
//   unit        — no I/O, runs anywhere
//   integration — `*.integration.test.ts`, requires the docker-compose Postgres
//                 (`docker compose up -d`)
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["{src,dashboard}/**/tests/**/*.test.{ts,tsx}"],
          exclude: ["{src,dashboard}/**/tests/**/*.integration.test.{ts,tsx}"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["{src,dashboard}/**/tests/**/*.integration.test.{ts,tsx}"],
          // A test here creates a schema, boots a server and spawns commands that
          // shell out to git, several suites at a time. The default allowance is
          // for tests that do none of that.
          testTimeout: 20_000,
          // And the same work happens in a `beforeAll`: a database to create, a
          // fixture checkout or two to build. Under the load of the whole project
          // running at once, that is not a 10-second job either.
          hookTimeout: 20_000,
        },
      },
    ],
  },
});
