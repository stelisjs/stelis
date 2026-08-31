import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export const config = {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
} satisfies StelisConfig;
