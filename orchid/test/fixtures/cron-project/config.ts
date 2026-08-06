import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  crons: {
    refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
    nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
  },
} satisfies OrchidConfig;
