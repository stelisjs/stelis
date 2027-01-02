import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { testApp, type TestApp } from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBotTemplate } from "../definitions/bot-template.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import {
  CreateChannel,
  MAX_CHANNEL_TOPIC,
  ResetChannelSession,
  SendChannelMessage,
  SetChannelTopic,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelOpened,
  ChannelTopicSet,
} from "../../system/events/stelis-events.js";
import type { BotChannelView } from "../services/chat-service.js";

const prompts: string[] = [];
let listed: BotChannelView[] = [];

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  seedData: [
    BotCreated.create({
      id: "scout",
      name: "scout",
      template: "plain",
      config: {},
    }),
  ],
  botTemplates: [
    defineBotTemplate({ name: "plain", configurable: {}, newSession: "plain" }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  app = await testApp(config, {
    bots: {
      scout: (session) => {
        prompts.push(session.prompt);
        listed = session.listChannels();
      },
    },
  });
});

afterEach(async () => {
  prompts.length = 0;
  listed = [];
  await app.stop();
});

const ARTICLE = "An article on the News page.\n\nHarbour bridge reopens";

async function article(topic?: string): Promise<string> {
  const outcome = await app.send(
    CreateChannel.create({
      channelId: "news-bridge",
      name: "Harbour bridge reopens",
      bots: [],
      public: true,
      ...(topic === undefined ? {} : { topic }),
    }),
  );
  return (outcome.result as { channelId: string }).channelId;
}

async function say(content: string): Promise<void> {
  await app.send(
    SendChannelMessage.create({ channelId: "news-bridge", content }),
  );
  await app.settled();
}

const block = (topic: string) =>
  [
    'channel news-bridge "Harbour bridge reopens" is about',
    ...topic.split("\n").map((line) => `    ${line}`),
  ].join("\n");

test("a channel is opened with the topic it is created with", async () => {
  await article(ARTICLE);

  expect(
    app.log
      .filter((entry) => ChannelOpened.is(entry) && !entry.payload.direct)
      .map((entry) => entry.payload),
  ).toEqual([
    {
      channelId: "news-bridge",
      name: "Harbour bridge reopens",
      bots: [],
      public: true,
      topic: ARTICLE,
    },
  ]);
});

test("a topic over 8,000 characters is refused", async () => {
  const create = (topic: string) =>
    CreateChannel.create({ name: "News", bots: [], topic });

  expect(create("x".repeat(MAX_CHANNEL_TOPIC)).payload.topic).toHaveLength(
    8_000,
  );
  expect(() => create("x".repeat(MAX_CHANNEL_TOPIC + 1))).toThrow();
  expect(() =>
    SetChannelTopic.create({
      channelId: "news-bridge",
      topic: "x".repeat(MAX_CHANNEL_TOPIC + 1),
    }),
  ).toThrow();
});

test("a bot added by a mention is told the whole topic, whatever the channel's history holds", async () => {
  const topic = Array.from(
    { length: 30 },
    (_, line) => `${line} ${"a".repeat(97)}`,
  ).join("\n");
  expect(topic.length).toBeGreaterThanOrEqual(3_000);
  await article(topic);
  for (let comment = 0; comment < 25; comment += 1) {
    await say(`${comment} ${"c".repeat(400)}`);
  }

  await say("@scout what do you think?");

  expect(prompts).toHaveLength(1);
  expect(prompts[0]).toContain(
    `${block(topic)}\n\nyou have been mentioned in channel news-bridge`,
  );
  expect(prompts[0]).toMatch(/from:user \(.+\) 24 c/);
  expect(prompts[0]).not.toMatch(/from:user \(.+\) 0 c/);
});

test("a session is told the topic once, and a new session is told it again", async () => {
  await article(ARTICLE);

  await say("@scout what do you think?");
  await say("@scout and now?");
  await app.send(ResetChannelSession.create({ channelId: "news-bridge" }));
  await say("@scout once more?");

  expect(prompts.map((prompt) => prompt.includes(block(ARTICLE)))).toEqual([
    true,
    false,
    true,
  ]);
  expect(prompts[1]).not.toContain("is about");
});

test("a changed topic is in the next turn of a bot in the channel", async () => {
  await article(ARTICLE);
  await say("@scout what do you think?");

  const outcome = await app.send(
    SetChannelTopic.create({
      channelId: "news-bridge",
      topic: "The bridge closed again.",
    }),
  );
  await say("@scout and now?");
  await say("@scout still?");

  expect(outcome).toMatchObject({
    status: "done",
    result: { channelId: "news-bridge" },
  });
  expect(
    app.log
      .filter((entry) => ChannelTopicSet.is(entry))
      .map((entry) => entry.payload),
  ).toEqual([{ channelId: "news-bridge", topic: "The bridge closed again." }]);
  expect(
    prompts[1]!.startsWith(`${block("The bridge closed again.")}\n\n`),
  ).toBe(true);
  expect(prompts[2]).not.toContain("is about");
});

test("setting the topic a channel has changes nothing, and an unknown channel is refused", async () => {
  await article(ARTICLE);

  await app.send(
    SetChannelTopic.create({ channelId: "news-bridge", topic: ARTICLE }),
  );
  expect(app.log.some((entry) => ChannelTopicSet.is(entry))).toBe(false);
  expect(
    await app.send(
      SetChannelTopic.create({ channelId: "missing", topic: ARTICLE }),
    ),
  ).toMatchObject({ status: "rejected" });
});

test("listChannels gives each channel's topic", async () => {
  await article(ARTICLE);
  await app.send(
    CreateChannel.create({ name: "Recipes", bots: [], public: true }),
  );

  await say("@scout which channels are there?");

  expect(
    listed
      .filter((channel) => channel.public)
      .map(({ name, topic }) => ({ name, topic })),
  ).toEqual([
    { name: "Harbour bridge reopens", topic: ARTICLE },
    { name: "Recipes", topic: undefined },
  ]);
});

test("a channel without a topic gives prompts with no topic block", async () => {
  await article();

  await say("@scout what do you think?");

  expect(prompts).toHaveLength(1);
  expect(prompts[0]).not.toContain("is about");
});
