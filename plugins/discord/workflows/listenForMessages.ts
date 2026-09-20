import { defineWorkflow, Started } from "stelisjs";
import type { API } from "@discordjs/core";
import { discordToken, type DiscordOptions } from "../options.js";
import { ImportMessage } from "../commands.js";
import { listenForMessages } from "../message-listener.js";

export function createMessageListenerWorkflow(api: API, options: DiscordOptions) {
  return defineWorkflow({
    name: "discord.listenForMessages",
    trigger: Started,
    async handler(_, context) {
      const token = discordToken(options);
      if (!token?.trim()) {
        console.warn(
          "Discord message listener is disabled. Set DISCORD_BOT_TOKEN to receive messages automatically.",
        );
        return;
      }
      api.rest.setToken(token);
      await listenForMessages(api.rest, token, context.signal, async (message) => {
        const outcome = await context.send(ImportMessage.create(message), { await: true });
        if (outcome.status !== "done") {
          throw new Error(outcome.reason ?? `Discord message import ${outcome.status}.`);
        }
      });
    },
  });
}
