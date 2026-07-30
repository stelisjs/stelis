// A project whose only participant is a feeder. Port and db come from the
// environment so the test can bind an ephemeral port and point at its own Postgres.
import type { OrchidConfig } from "event-orchid";
import counting from "./counting.ts";
import { Tick } from "./events.ts";

export default {
  port: Number(process.env.ORCHID_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Tick },
  feeders: [counting],
} satisfies OrchidConfig;
