import { z } from "zod";
import { command, defineHandler, event, type StelisConfig } from "stelisjs";

const SummarizeCommand = command("Summarize", z.object({}));
const SummarizeEvent = event("Summarize", z.object({}));

const summarize = defineHandler({ trigger: SummarizeCommand, handler: async () => {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { SummarizeEvent },
  commands: { SummarizeCommand },
  handlers: [summarize],
} satisfies StelisConfig;
