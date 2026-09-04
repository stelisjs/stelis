import { z } from "zod";
import { command, event, type StelisConfig } from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Summarized },
  commands: { Summarize },
} satisfies StelisConfig;
