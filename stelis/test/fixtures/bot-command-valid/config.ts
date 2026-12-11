import { z } from "zod";
import { local, command, defineHandler } from "stelisjs";

const Read = command("Read", z.object({}));
const handler = defineHandler({
  trigger: Read,
  handler: async () => ({ count: 1 }),
});

export default {
  mcp: { tools: [Read] },
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  commands: { Read },
  handlers: [handler],
  botTemplates: [
    { name: "reader", configurable: {}, newSession: "true", mcpTools: [Read] },
  ],
};
