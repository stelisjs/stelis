import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  crons: {
    // Parses, but February 30th never comes.
    tick: { cron: "0 0 30 2 *", script: "scripts/tick.ts" },
  },
} satisfies OrchidConfig;
