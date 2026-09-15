import { z } from "zod";
import { command, defineHandler } from "stelisjs";
const Read = command("Read", z.object({}));
const handler = defineHandler({ trigger: Read, handler: async () => ({ count: 1 }) });
export default {
  db: "postgres://localhost/stelis",
  events: {},
  commands: { Read },
  handlers: [handler],
  mcp: { tools: [Read, Read] },
};
