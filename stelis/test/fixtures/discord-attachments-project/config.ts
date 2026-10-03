import {
  defineDynamicBotTemplate,
  DynamicBotCreated,
  SendChatMessage,
  TriggerAdded,
  type StelisConfig,
} from "stelisjs";
import { createDiscordPlugin } from "stelisjs/plugins/discord";
import botConfig from "../bot-project/config.ts";

// Only the fixture's CDN is mocked. Bot processes, HTTP, storage and Postgres are real.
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
const reader = defineDynamicBotTemplate({
  ...botConfig.bots[0],
  name: "reader",
  configurable: {},
});
export default {
  db: process.env.DATABASE_URL!,
  port: Number(process.env.STELIS_PORT ?? 0),
  uploads: { dir: process.env.STELIS_UPLOADS_DIR },
  events: {},
  plugins: [{ ...plugin, workflows: [plugin.workflows[0]] }],
  dynamicBotTemplates: [reader],
  seedData: [
    {
      ...DynamicBotCreated.create({
        id: "reader",
        name: "Reader",
        template: "reader",
        config: {},
        newSessionPrompt: "{{pending}}",
        reopenedSessionPrompt: "{{pending}}",
      }),
      streamId: "dynamic-bot:reader",
    },
    {
      ...TriggerAdded.create({
        id: "channel-42",
        on: {
          ...plugin.triggerTemplates[0].trigger.on,
          where: { channelId: "42", authorIsBot: false },
        },
        dispatch: {
          type: SendChatMessage.name,
          payload: {
            bot: "reader",
            content: "{{payload.content}}",
            attachments: "{{payload.attachments}}",
          },
        },
      }),
      streamId: "triggers",
    },
  ],
} satisfies StelisConfig;
