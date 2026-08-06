import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  crons: {
    tick: { cron: "every 5 minutes", script: "scripts/tick.ts" },
  },
} satisfies OrchidConfig;
