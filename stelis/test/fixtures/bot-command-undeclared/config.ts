import { z } from "zod";
import { local, command, defineBot } from "stelisjs";

const Read = command("Read", z.object({}));

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  commands: {},
  bots: [
    defineBot({
      id: "reader",
      name: "reader",
      newSession: "true",
      mcpTools: [Read],
    }),
  ],
};
