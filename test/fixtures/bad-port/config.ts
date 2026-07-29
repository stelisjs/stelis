import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  port: 70000,
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
} satisfies OrchidConfig;
