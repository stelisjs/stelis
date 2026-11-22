import { z } from "zod";
import { local, event, type StelisConfig } from "stelisjs";

const comment = z.object({ id: z.string() });
const CommentsAdded = event(
  "CommentsAdded",
  z.object({ comments: z.array(comment) }),
);

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { CommentsAdded, comment },
} as unknown as StelisConfig;
