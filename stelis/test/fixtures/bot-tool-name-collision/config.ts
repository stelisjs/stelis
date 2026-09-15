import { z } from "zod";
import { command, defineBot, defineWorkflow } from "stelisjs";

const Read = command("Read", z.object({}));
const flow = defineWorkflow({ name: "Read", trigger: Read, handler: async () => ({ count: 1 }) });

export default {
  db: "postgres://localhost/stelis",
  events: {},
  commands: { Read },
  workflows: [flow],
  bots: [defineBot({ name: "reader", newSessionCli: "true", mcpTools: [Read, flow] })],
};
