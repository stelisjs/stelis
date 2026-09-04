import { z } from "zod";
import { command, defineWorkflow, event, type StelisConfig } from "stelisjs";

const SummarizeCommand = command("Summarize", z.object({}));
const SummarizeEvent = event("Summarize", z.object({}));

const flow = defineWorkflow({ name: "flow", trigger: SummarizeCommand, handler: async () => {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { SummarizeEvent },
  commands: { SummarizeCommand },
  workflows: [flow],
} satisfies StelisConfig;
