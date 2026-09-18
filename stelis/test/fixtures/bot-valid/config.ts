import { z } from "zod";
import { command, defineBot, defineWorkflow, event, type StelisConfig } from "stelisjs";
import { discordConnector } from "stelisjs/connectors/discord";

export const discord = discordConnector({ id: "team", token: () => "secret" });
export const inbox = discord.directMessages({ id: "helper-inbox" });

const Rebase = command("Rebase", z.object({ branch: z.string() }));
const Rebased = event("Rebased", z.object({ branch: z.string() }));

export const rebaseFlow = defineWorkflow({
  name: "rebaseFlow",
  trigger: Rebase,
  async handler(rebase, { emit }) {
    await emit(Rebased.create({ branch: rebase.payload.branch }));
    return { branch: rebase.payload.branch };
  },
});

export const helper = defineBot({
  id: "helper",
  name: "helper",
  newSessionPrompt: "You are the release helper.",
  newSession: ({ prompt, message }) => `echo ${JSON.stringify(`${prompt}\n${message.content}`)}`,
  mcpTools: [rebaseFlow],
  connections: [inbox],
});

export default {
  mcp: { tools: [rebaseFlow] },
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Rebased },
  commands: { Rebase },
  workflows: [rebaseFlow],
  connectors: [discord],
  bots: [helper],
} satisfies StelisConfig;
