import { cron, defineWorkflow, type StelisConfig } from "stelisjs";
export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  workflows: [
    defineWorkflow({
      name: "refreshFeed",
      trigger: cron("*/5 * * * *"),
      async handler(_, { execute }) {
        await execute({ command: "node scripts/refresh-feed.ts" });
      },
    }),
    defineWorkflow({
      name: "nightlyReport",
      trigger: cron("30 2 * * *"),
      async handler(_, { execute }) {
        await execute({ command: "node scripts/report.ts", cwd: "../reports" });
      },
    }),
  ],
} satisfies StelisConfig;
