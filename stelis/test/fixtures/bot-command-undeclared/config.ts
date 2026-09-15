import { z } from "zod";
import { command, defineBot } from "stelisjs";

const Read = command("Read", z.object({}));

export default {
  db: "postgres://localhost/stelis",
  events: {},
  commands: {},
  bots: [defineBot({ name: "reader", newSessionCli: "true", mcpTools: [Read] })],
};
