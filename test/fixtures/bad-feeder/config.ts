// A feeder entry that never went through `defineFeeder`, so the loader has to
// refuse it rather than the host discovering it one restart at a time.
import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ticked = event("Ticked", z.object({}));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ticked },
  feeders: [{ name: "notAFeeder" }],
} as unknown as OrchidConfig;
