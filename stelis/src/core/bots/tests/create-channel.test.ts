import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBotTemplate } from "../definitions/bot-template.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import {
  CreateBot,
  CreateChannel,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelOpened,
} from "../../system/events/stelis-events.js";

const notified: string[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  seedData: [
    BotCreated.create({
      id: "scout",
      name: "Scout",
      template: "scout",
      config: {},
    }),
  ],
  botTemplates: [
    defineBotTemplate({ name: "scout", configurable: {}, newSession: "scout" }),
    defineBotTemplate({ name: "plain", configurable: {}, newSession: "plain" }),
  ],
};

let app: TestApp;
let critic: string;

beforeEach(async () => {
  app = await testApp(config, {
    bots: {
      scout: () => {
        notified.push("scout");
      },
    },
  });
  const created = await app.send(
    CreateBot.create({ name: "Critic", template: "plain" }),
  );
  critic = (created.result as { id: string }).id;
  await app.settled();
});

afterEach(async () => {
  notified.length = 0;
  await app.stop();
});

test("opens a channel with the bots and their subscriptions, which routes messages like any other", async () => {
  const outcome = await app.send(
    CreateChannel.create({
      name: "research",
      bots: [
        { bot: "scout", notify: "all" },
        { bot: critic, notify: "mentions" },
      ],
    }),
  );

  expect(outcome.status).toBe("done");
  const { channelId } = outcome.result as { channelId: string };
  expect(
    app.log
      .filter((entry) => ChannelOpened.is(entry) && !entry.payload.direct)
      .map((entry) => entry.payload),
  ).toEqual([
    {
      channelId,
      name: "research",
      bots: [
        { bot: "scout", notify: "all" },
        { bot: critic, notify: "mentions" },
      ],
    },
  ]);

  await app.send(SendChannelMessage.create({ channelId, content: "news?" }));
  await app.settled();

  expect(notified).toEqual(["scout"]);
  expect(app.sessions.specs.map(({ command }) => command)).toEqual([
    "plain",
    "scout",
  ]);
});

test("refuses a bot that does not exist", async () => {
  expect(
    await app.send(
      CreateChannel.create({
        name: "research",
        bots: [
          { bot: "scout", notify: "all" },
          { bot: "nobody", notify: "mentions" },
        ],
      }),
    ),
  ).toMatchObject({ status: "rejected", reason: 'Unknown bot "nobody".' });
  expect(
    app.log.some((entry) => ChannelOpened.is(entry) && !entry.payload.direct),
  ).toBe(false);
});

test("refuses a bot listed twice", async () => {
  expect(
    await app.send(
      CreateChannel.create({
        name: "research",
        bots: [
          { bot: "scout", notify: "all" },
          { bot: "scout", notify: "mentions" },
        ],
      }),
    ),
  ).toMatchObject({
    status: "rejected",
    reason: 'Channel "research" subscribes bot "scout" twice.',
  });
  expect(
    app.log.some((entry) => ChannelOpened.is(entry) && !entry.payload.direct),
  ).toBe(false);
});

test("opens a channel under the id the app chooses, once", async () => {
  const create = (name: string) =>
    app.send(
      CreateChannel.create({
        channelId: "recipe-42",
        name,
        bots: [],
        public: true,
      }),
    );

  expect((await create("Carbonara")).result).toEqual({
    channelId: "recipe-42",
  });
  await app.send(
    SendChannelMessage.create({ channelId: "recipe-42", content: "@scout ?" }),
  );
  await app.settled();
  expect((await create("Amatriciana")).result).toEqual({
    channelId: "recipe-42",
  });

  expect(
    app.log
      .filter((entry) => ChannelOpened.is(entry) && !entry.payload.direct)
      .map((entry) => entry.payload),
  ).toEqual([
    { channelId: "recipe-42", name: "Carbonara", bots: [], public: true },
  ]);
  expect(notified).toEqual(["scout"]);
});
