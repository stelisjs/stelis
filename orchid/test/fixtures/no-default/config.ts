import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export const config = {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
} satisfies OrchidConfig;
