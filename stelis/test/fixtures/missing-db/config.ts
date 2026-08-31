import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  events: { Ping },
} as StelisConfig;
