import { defineWorkflow, Started } from "stelisjs";
import type { API } from "@discordjs/core";
import { discordToken, type DiscordOptions } from "../options.js";
import { SettingsChanged } from "../events.js";
import { ImportMessage } from "../commands.js";
import { listenForMessages } from "../message-listener.js";

export function createMessageListenerWorkflow(api: API, options: DiscordOptions) {
  return defineWorkflow({
    name: "discord.listenForMessages",
    trigger: [Started, SettingsChanged],
    concurrency: { limit: 1, onOverlap: "restart" },
    async handler(_, context) {
      const token = await discordToken(options, context.fold);
      if (!token?.trim()) {
        console.warn(
          "Discord message listener is disabled. Set the bot token in Settings > Plugins > discord, or set DISCORD_BOT_TOKEN.",
        );
        return;
      }
      api.rest.setToken(token);
      await listenForMessages(api.rest, token, context.signal, async (message) => {
        const outcome = await context.send(ImportMessage.create(message), { await: true });
        if (outcome.status !== "done") {
          throw new Error(outcome.reason ?? `Discord message import ${outcome.status}.`);
        }
        if (outcome.result?.failed === true)
          console.warn(
            `Discord message ${message.messageId} attachment import failed; fetch it again to retry.`,
          );
      });
    },
  });
}
