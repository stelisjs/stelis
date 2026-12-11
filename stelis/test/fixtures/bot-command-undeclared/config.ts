import { z } from "zod";
import { local, command } from "stelisjs";

const Read = command("Read", z.object({}));

export default {
  api: local({ db: "postgres://localhost/stelis" }),
  events: {},
  commands: {},
  botTemplates: [
    { name: "reader", configurable: {}, newSession: "true", mcpTools: [Read] },
  ],
};
