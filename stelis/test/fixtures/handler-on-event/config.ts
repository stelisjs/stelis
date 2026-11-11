import { z } from "zod";
import { command, defineHandler, event, type HandlerDef, type StelisConfig } from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

const summarize = defineHandler({ trigger: Summarize, handler: async () => {} });
const onSummarized = {
  trigger: Summarized,
  concurrency: summarize.concurrency,
  handler: async () => {},
} as unknown as HandlerDef;

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Summarized },
  commands: { Summarize },
  handlers: [summarize, onSummarized],
} satisfies StelisConfig;
