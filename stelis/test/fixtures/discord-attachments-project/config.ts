import {
  local,
  defineBotTemplate,
  BotCreated,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";
import { createDiscordPlugin, SettingsChanged } from "stelisjs/plugins/discord";
import { attachmentReader } from "../bot-project/config.ts";

const realFetch = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  if (String(input).startsWith("https://cdn.discordapp.com/attachments/42/")) {
    console.log("Mock CDN download");
    const id = new URL(String(input)).pathname.split("/")[3];
    return new Response(`bytes ${id}`);
  }
  return realFetch(input, init);
};
const plugin = createDiscordPlugin({ token: "fixture-token" });
const reader = defineBotTemplate({
  ...attachmentReader,
  name: "reader",
  configurable: {},
});
export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  uploads: { dir: process.env.STELIS_UPLOADS_DIR },
  events: {},
  plugins: [
    {
      ...plugin,
      processManagers: {
        forwardMessages: plugin.processManagers.forwardMessages,
      },
    },
  ],
  botTemplates: [reader],
  seedData: [
    BotCreated.create({
      id: "reader",
      name: "Reader",
      template: "reader",
      config: {},
    }),
    SettingsChanged.create({ channelId: "42", bot: "reader" }),
  ],
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...channelHandlers,
  ],
} satisfies StelisConfig;
