import { z } from "zod";
import { command, defineBot, defineWorkflow, type StelisConfig } from "stelisjs";

const Rebase = command("Rebase", z.object({ branch: z.string() }));
const rebaseFlow = defineWorkflow({ name: "rebaseFlow", trigger: Rebase, async handler() {} });

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: {},
  commands: { Rebase },
  handlers: [{ trigger: Rebase, async handler() {} }],
  bots: [defineBot({ id: "helper", name: "helper", newSession: "true", mcpTools: [rebaseFlow] })],
} satisfies StelisConfig;
