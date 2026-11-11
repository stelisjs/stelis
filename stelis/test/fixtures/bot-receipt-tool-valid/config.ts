import { z } from "zod";
import { command, defineBot, defineHandler, tool } from "stelisjs";

const Read = command("Read", z.object({}));
const handler = defineHandler({ trigger: Read, handler: async () => ({ count: 1 }) });

export default {
  mcp: { tools: [tool(Read, { await: false })] },
  db: "postgres://localhost/stelis",
  events: {},
  commands: { Read },
  handlers: [handler],
  bots: [
    defineBot({
      id: "reader",
      name: "reader",
      newSession: "true",
      mcpTools: [tool(Read, { await: false })],
    }),
  ],
};
