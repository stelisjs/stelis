import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  crons: {
    refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
    nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
  },
} satisfies StelisConfig;
