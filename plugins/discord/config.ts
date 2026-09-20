import { API } from "@discordjs/core";
import { REST } from "@discordjs/rest";
import { definePlugin } from "stelisjs";
import * as events from "./events.js";
import * as commands from "./commands.js";
import type { DiscordOptions } from "./options.js";
import { importMessage } from "./handlers/importMessage.js";
import { createSendMessageHandler } from "./handlers/sendMessage.js";
import { createFetchMessagesWorkflow } from "./workflows/fetchMessages.js";
import { createMessageListenerWorkflow } from "./workflows/listenForMessages.js";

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
    events,
    commands,
    handlers: [createSendMessageHandler(api, options), importMessage],
    workflows: [
      createFetchMessagesWorkflow(api, options),
      createMessageListenerWorkflow(api, options),
    ],
  });
}

export default createDiscordPlugin();
