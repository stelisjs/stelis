import { z } from "zod";
import { local, command, event, type StelisConfig } from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Summarized },
  commands: { Summarize },
} satisfies StelisConfig;
