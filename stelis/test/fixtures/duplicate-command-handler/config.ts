import { z } from "zod";
import { command, defineWorkflow, event, type StelisConfig } from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

const first = defineWorkflow({ name: "first", trigger: Summarize, handler: async () => {} });
const second = defineWorkflow({ name: "second", trigger: Summarize, handler: async () => {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Summarized },
  commands: { Summarize },
  workflows: [first, second],
} satisfies StelisConfig;
