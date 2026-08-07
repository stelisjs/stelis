import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const comment = z.object({ id: z.string() });
const CommentsAdded = event("CommentsAdded", z.object({ comments: z.array(comment) }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { CommentsAdded, comment },
} as unknown as OrchidConfig;
