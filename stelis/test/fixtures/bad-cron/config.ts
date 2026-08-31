import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  crons: {
    tick: { cron: "every 5 minutes", script: "scripts/tick.ts" },
  },
} satisfies StelisConfig;
