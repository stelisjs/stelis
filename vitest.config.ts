import { defineConfig } from "vitest/config";

//   unit        — no I/O, runs anywhere
//   integration — requires the docker-compose Postgres (`docker compose up -d`)
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["test/unit/**/*.test.ts", "src/**/*.test.ts"],
        },
      },
      {
        test: {
          name: "integration",
          include: ["test/integration/**/*.test.ts"],
        },
      },
    ],
  },
});
