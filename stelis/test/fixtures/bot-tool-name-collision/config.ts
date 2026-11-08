import { z } from "zod";
import { command, defineBot, defineWorkflow } from "stelisjs";

const Read = command("Read", z.object({}));
const flow = defineWorkflow({ trigger: Read, handler: async () => {} });

export default {
  db: "postgres://localhost/stelis",
  events: {},
  commands: { Read },
  workflows: { Read: flow },
  bots: [defineBot({ id: "reader", name: "reader", newSession: "true", mcpTools: [Read, flow] })],
};
