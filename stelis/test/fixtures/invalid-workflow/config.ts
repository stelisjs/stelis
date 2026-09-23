import { z } from "zod";
import { event, type StelisConfig } from "stelisjs";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  workflows: [{ name: "unscheduled", trigger: [], handler: async () => {} }],
} satisfies StelisConfig;
