import { API } from "@discordjs/core";
import { REST, type ResponseLike } from "@discordjs/rest";
import { definePlugin } from "stelisjs";
import { createFieldOptions } from "./field-options.js";
import * as events from "./events.js";
import * as commands from "./commands.js";
import type { DiscordOptions } from "./options.js";
import { createImportMessageHandler } from "./handlers/importMessage.js";
import { createSendMessageHandler } from "./handlers/sendMessage.js";
import { createFetchMessagesHandler } from "./handlers/fetchMessages.js";
import { createFetchMissedMessagesHandler } from "./handlers/fetchMissedMessages.js";
import { createMissedMessagesFetcher } from "./process-managers/fetchMissedMessages.js";
import { createMessageListener } from "./process-managers/listenForMessages.js";
import { createMessageForwarder } from "./process-managers/forwardMessages.js";
import { createReplySender } from "./process-managers/sendReplies.js";

export * from "./events.js";
export * from "./commands.js";
export type { DiscordOptions } from "./options.js";

export function createDiscordPlugin(options: DiscordOptions = {}) {
  const api = new API(
    new REST({
      version: "10",
      timeout: 30_000,
      retries: 0,
      makeRequest: (url, init) =>
        fetch(
          url,
          init as Parameters<typeof fetch>[1],
        ) as Promise<ResponseLike>,
    }),
  );

  return definePlugin({
    name: "discord",
    description:
      "Send messages from a Discord channel to a bot and post its replies back",
    icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#5865f2"/><path fill="#fff" d="M33.4 13.7a25 25 0 0 0-6.2-1.9l-.8 1.6a23 23 0 0 0-4.8 0l-.8-1.6a25 25 0 0 0-6.2 1.9C10.7 19.5 9.7 25.2 10.2 30.8a25 25 0 0 0 7.6 3.8l1.5-2.5-2.4-1.2.6-.5a21 21 0 0 0 13 0l.6.5-2.4 1.2 1.5 2.5a25 25 0 0 0 7.6-3.8c.6-6.5-1.1-12.2-4.4-17.1Z"/><ellipse cx="18.6" cy="24" rx="2.4" ry="2.8" fill="#5865f2"/><ellipse cx="29.4" cy="24" rx="2.4" ry="2.8" fill="#5865f2"/></svg>')}`,
    setupGuide: {
      title: "How to get a Discord token?",
      steps: [
        "Open the [Discord Developer Portal](https://discord.com/developers/applications) and create a new application.",
        "On the Bot page, select Reset Token and copy the token. On the same page, turn on Message Content Intent.",
        "On the OAuth2 page, under OAuth2 URL Generator, select the `bot` scope and the View Channels, Send Messages and Read Message History permissions. Open the generated URL and add the bot to your server.",
        "Stop the app and start it again with the token: `DISCORD_BOT_TOKEN=<your token> pnpm start`",
      ],
    },
    userSettings: events.SettingsChanged,
    fieldOptions: createFieldOptions(api, options),
    events,
    commands,
    handlers: [
      createSendMessageHandler(api, options),
      createImportMessageHandler(api, options),
      createFetchMessagesHandler(api, options),
      createFetchMissedMessagesHandler(api, options),
    ],
    processManagers: {
      listenForMessages: createMessageListener(api, options),
      fetchMissedMessages: createMissedMessagesFetcher(),
      forwardMessages: createMessageForwarder(),
      sendReplies: createReplySender(),
    },
  });
}

export default createDiscordPlugin();
