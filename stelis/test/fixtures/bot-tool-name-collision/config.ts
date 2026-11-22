import { z } from "zod";
import { local, command, defineBot, defineHandler } from "stelisjs";

const Read = command("Read", z.object({}));
const ReadAgain = command("Read", z.object({ page: z.number().optional() }));

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  commands: { Read },
  handlers: [defineHandler({ trigger: Read, handler: async () => {} })],
  bots: [
    defineBot({
      id: "reader",
      name: "reader",
      newSession: "true",
      mcpTools: [Read, ReadAgain],
    }),
  ],
};
