import { event } from "event-stelis/events";
import { z } from "zod";

export const Tick = event("Tick", z.object({ n: z.number() }));

export const NoteAppended = event(
  "NoteAppended",
  z.object({ n: z.number(), line: z.string() }),
);

export const NoteFailed = event(
  "NoteFailed",
  z.object({ n: z.number(), reason: z.string() }),
);

export const SummaryRequested = event("SummaryRequested", z.object({}));

export const NotesSummarized = event(
  "NotesSummarized",
  z.object({ summary: z.string() }),
);
