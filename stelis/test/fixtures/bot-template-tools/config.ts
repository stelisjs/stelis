import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  type StelisConfig,
} from "stelisjs";

export const Rebase = command("Rebase", z.object({ branch: z.string() }));
const Rebased = event("Rebased", z.object({ branch: z.string() }));

const rebase = defineHandler({
  trigger: Rebase,
  async handler(sent, { emit }) {
    await emit(Rebased.create({ branch: sent.payload.branch }));
  },
});

export default {
  mcp: { tools: [Rebase] },
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Rebased },
  commands: { Rebase },
  handlers: [rebase],
  botTemplates: [
    {
      name: "helper",
      configurable: {},
      instructions: "You are the release helper.",
      newSession: ({ prompt }) => `echo ${JSON.stringify(prompt)}`,
      mcpTools: [Rebase],
    },
  ],
} satisfies StelisConfig;
