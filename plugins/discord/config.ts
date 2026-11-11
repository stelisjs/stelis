import { API } from "@discordjs/core";
import { REST } from "@discordjs/rest";
import { ChatMessageSent, definePlugin, SendChatMessage } from "stelisjs";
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

export * from "./events.js";
export * from "./commands.js";
export type { DiscordOptions } from "./options.js";

export function createDiscordPlugin(options: DiscordOptions = {}) {
  const api = new API(
    new REST({
      version: "10",
      timeout: 30_000,
      retries: 0,
      makeRequest: (url, init) => fetch(url, init as Parameters<typeof fetch>[1]),
    }),
  );

  return definePlugin({
    name: "discord",
    description: "Send and receive Discord messages",
    icon: `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="#5865f2"/><path fill="#fff" d="M33.4 13.7a25 25 0 0 0-6.2-1.9l-.8 1.6a23 23 0 0 0-4.8 0l-.8-1.6a25 25 0 0 0-6.2 1.9C10.7 19.5 9.7 25.2 10.2 30.8a25 25 0 0 0 7.6 3.8l1.5-2.5-2.4-1.2.6-.5a21 21 0 0 0 13 0l.6.5-2.4 1.2 1.5 2.5a25 25 0 0 0 7.6-3.8c.6-6.5-1.1-12.2-4.4-17.1Z"/><ellipse cx="18.6" cy="24" rx="2.4" ry="2.8" fill="#5865f2"/><ellipse cx="29.4" cy="24" rx="2.4" ry="2.8" fill="#5865f2"/></svg>')}`,
    userSettings: events.SettingsChanged,
    fieldOptions: createFieldOptions(api, options),
    events,
    commands,
    triggerTemplates: [
      {
        name: "discord.channelMessage",
        title: "Discord message in a channel",
        description:
          "Sends messages people post in one channel to a bot. Choose a server and channel the Discord bot can access, and the bot.",
        trigger: {
          on: {
            kind: "event",
            type: events.MessageReceived.name,
            where: { channelId: "", authorIsBot: false },
          },
          dispatch: {
            type: SendChatMessage.name,
            payload: {
              bot: "",
              content: "{{payload.content}}",
              attachments: "{{payload.attachments}}",
            },
          },
        },
      },
      {
        name: "discord.replyToChannel",
        title: "Send bot replies to a Discord channel",
        description:
          "Posts every message one bot sends in its chat to one channel. Discord refuses messages over 2000 characters, so those are not posted.",
        trigger: {
          on: { kind: "event", type: ChatMessageSent.name, where: { bot: "" } },
          dispatch: {
            type: commands.SendMessage.name,
            payload: { channelId: "", content: "{{payload.content}}" },
          },
        },
      },
      {
        name: "discord.missedMessages",
        title: "Missed Discord messages in a channel",
        description:
          "Sends the messages people posted in one channel while Stelis was stopped to a bot as one chat message. Stelis fetches them when it starts, for every channel it has received a message from.",
        trigger: {
          on: { kind: "event", type: events.MissedMessagesReceived.name, where: { channelId: "" } },
          dispatch: {
            type: SendChatMessage.name,
            payload: {
              bot: "",
              content: "{{payload.content}}",
              attachments: "{{payload.attachments}}",
            },
          },
        },
      },
    ],
    handlers: [
      createSendMessageHandler(api, options),
      createImportMessageHandler(api, options),
      createFetchMessagesHandler(api, options),
      createFetchMissedMessagesHandler(api, options),
    ],
    processManagers: {
      listenForMessages: createMessageListener(api, options),
      fetchMissedMessages: createMissedMessagesFetcher(),
    },
  });
}

export default createDiscordPlugin();
