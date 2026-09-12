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
  name: "helper",
  persona: "You are the release helper.",
  command: ({ prompt, message }) => `echo ${JSON.stringify(`${prompt}\n${message.content}`)}`,
  tools: [rebaseFlow],
  connections: [inbox],
});

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Rebased },
  commands: { Rebase },
  workflows: [rebaseFlow],
  connectors: [discord],
  bots: [helper],
} satisfies StelisConfig;
