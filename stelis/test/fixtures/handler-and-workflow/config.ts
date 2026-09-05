import { z } from "zod";
import { command, defineHandler, defineWorkflow, event, type StelisConfig } from "stelisjs";

const Summarize = command("Summarize", z.object({}));
const Summarized = event("Summarized", z.object({}));

const flow = defineWorkflow({ name: "flow", trigger: Summarize, handler: async () => {} });
const handler = defineHandler({ trigger: Summarize, handler: async () => {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Summarized },
  commands: { Summarize },
  workflows: [flow],
  handlers: [handler],
} satisfies StelisConfig;
