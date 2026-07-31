// Every event this project can append. Users declare name + payload; orchid owns
// the envelope (identity, lineage, origin). The record this module exports is the
// registry `config.ts` hands over — nothing outside it can be appended.
import { event } from "event-orchid";
import { z } from "zod";

// What the timer feeder brings in from the outside world, and what spawns a
// pipeline instance. `n` counts ticks, rebuilt from history on restart.
export const Tick = event("Tick", z.object({ n: z.number() }));

// The note task's outcomes.
export const NoteAppended = event(
  "NoteAppended",
  z.object({ n: z.number(), line: z.string() }),
);

export const NoteFailed = event(
  "NoteFailed",
  z.object({ n: z.number(), reason: z.string() }),
);
