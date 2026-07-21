import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));

export default {
  port: 1234,
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  ui: [
    { port: 1235, entrypoint: "./ui/a" },
    { port: 1235, entrypoint: "./ui/b" },
  ],
} satisfies OrchidConfig;
