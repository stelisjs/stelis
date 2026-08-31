import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const comment = z.object({ id: z.string() });
const CommentsAdded = event("CommentsAdded", z.object({ comments: z.array(comment) }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { CommentsAdded, comment },
} as unknown as StelisConfig;
