import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  testApp,
  type FakeBotSession,
  type TestApp,
} from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBotTemplate } from "../definitions/bot-template.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import {
  CreateChannel,
  ListChannels,
  ReadChannel,
  SendChannelMessage,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelOpened,
  type Subscription,
} from "../../system/events/stelis-events.js";
import type { ChannelSummary } from "../services/chat-service.js";

type Script = (session: FakeBotSession) => unknown;

const scripts: Record<string, Script[]> = { scout: [], critic: [] };
const started: { bot: string; channelId: string; prompt: string }[] = [];

function play(bot: string) {
  return async (session: FakeBotSession) => {
    started.push({
      bot,
      channelId: session.channelId,
      prompt: session.prompt,
    });
    await scripts[bot]!.shift()?.(session);
  };
}

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  seedData: ["scout", "critic"].map((id) =>
    BotCreated.create({ id, name: id, template: "plain", config: {} }),
  ),
  botTemplates: [
    defineBotTemplate({ name: "plain", configurable: {}, newSession: "plain" }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  app = await testApp(config, {
    bots: { scout: play("scout"), critic: play("critic") },
  });
});

afterEach(async () => {
  scripts["scout"] = [];
  scripts["critic"] = [];
  started.length = 0;
  await app.stop();
});

async function channel(
  name: string,
  { bots = [], open }: { bots?: Subscription[]; open?: true } = {},
): Promise<string> {
  const outcome = await app.send(
    CreateChannel.create({ name, bots, ...(open ? { public: true } : {}) }),
  );
  return (outcome.result as { channelId: string }).channelId;
}

async function say(channelId: string, content: string): Promise<void> {
  await app.send(SendChannelMessage.create({ channelId, content }));
  await app.settled();
}

async function inSession<T>(
  bot: string,
  script: (session: FakeBotSession) => T | Promise<T>,
): Promise<T> {
  let outcome: { value: T } | { error: unknown } | undefined;
  scripts[bot]!.push(async (session) => {
    try {
      outcome = { value: await script(session) };
    } catch (error) {
      outcome = { error };
    }
  });
  await app.send(SendChannelMessage.create({ bot, content: "go" }));
  await app.settled();
  started.length = 0;
  if (outcome === undefined) {
    throw new Error(`${bot}'s session did not run.`);
  }
  if ("error" in outcome) {
    throw outcome.error;
  }
  return outcome.value;
}

async function botsOf(channelId: string): Promise<Subscription[]> {
  const { channels } = (await app.query(ListChannels.create({}))) as {
    channels: ChannelSummary[];
  };
  return channels.find((each) => each.channelId === channelId)!.bots;
}

const joined = () =>
  app.log.filter((entry) => ChannelJoined.is(entry)).map((e) => e.payload);

test("a public channel with no bots is opened public", async () => {
  const id = await channel("Article", { open: true });

  expect(
    app.log
      .filter((entry) => ChannelOpened.is(entry) && !entry.payload.direct)
      .map((entry) => entry.payload),
  ).toEqual([{ channelId: id, name: "Article", bots: [], public: true }]);
});

test("a bot lists public channels and its own, and reads a public channel it is outside", async () => {
  const article = await channel("Article", { open: true });
  const planning = await channel("Planning", {
    bots: [{ bot: "critic", notify: "all" }],
  });
  await say(article, "first comment");

  const { listed, messages } = await inSession("scout", (session) => ({
    listed: session.listChannels(),
    messages: session.getMessages(article).map(({ content }) => content),
  }));

  expect(listed.find((each) => each.channelId === article)).toMatchObject({
    name: "Article",
    public: true,
    joined: false,
    bots: [],
    lastMessageAt: expect.any(String),
  });
  expect(listed.some((each) => each.channelId === planning)).toBe(false);
  expect(messages).toEqual(["first comment"]);
  await expect(
    inSession("scout", (session) => session.getMessages(planning)),
  ).rejects.toThrow('Bot "scout" is not subscribed');
});

test("joinChannel subscribes the bot on mentions, and refuses a private channel", async () => {
  const article = await channel("Article", { open: true });
  const planning = await channel("Planning", {
    bots: [{ bot: "critic", notify: "all" }],
  });

  await inSession("scout", (session) => session.joinChannel(article));

  expect(joined()).toEqual([
    { channelId: article, bot: "scout", notify: "mentions" },
  ]);
  await expect(
    inSession("scout", (session) => session.joinChannel(planning)),
  ).rejects.toThrow(`Channel "${planning}" is private`);
});

test('joinChannel with "all" makes the user\'s next message start the bot', async () => {
  const article = await channel("Article", { open: true });
  await inSession("scout", (session) => session.joinChannel(article));
  await say(article, "no mention");
  expect(started).toEqual([]);

  await inSession("scout", (session) => session.joinChannel(article, "all"));
  await say(article, "still no mention");

  expect(joined().at(-1)).toEqual({
    channelId: article,
    bot: "scout",
    notify: "all",
  });
  expect(started.map(({ bot, channelId }) => [bot, channelId])).toEqual([
    ["scout", article],
  ]);
});

test("two bots that join at the same time are both in the channel", async () => {
  const article = await channel("Article", { open: true });
  let release = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  for (const bot of ["scout", "critic"]) {
    scripts[bot]!.push(async (session) => {
      await gate;
      await session.joinChannel(article);
    });
  }
  await app.send(SendChannelMessage.create({ bot: "scout", content: "go" }));
  await app.send(SendChannelMessage.create({ bot: "critic", content: "go" }));
  release();
  await app.settled();

  expect(await botsOf(article)).toEqual([
    { bot: "scout", notify: "mentions" },
    { bot: "critic", notify: "mentions" },
  ]);
});

test("leaveChannel takes the bot out, and refuses a private channel", async () => {
  const article = await channel("Article", { open: true });
  const planning = await channel("Planning", {
    bots: [{ bot: "scout", notify: "all" }],
  });
  await inSession("scout", (session) => session.joinChannel(article, "all"));

  await inSession("scout", (session) => session.leaveChannel(article));
  await say(article, "anyone?");

  expect(
    app.log.filter((entry) => ChannelLeft.is(entry)).map((e) => e.payload),
  ).toEqual([{ channelId: article, bot: "scout" }]);
  expect(started).toEqual([]);
  await expect(
    inSession("scout", (session) => session.leaveChannel(planning)),
  ).rejects.toThrow(`Channel "${planning}" is private`);
  await expect(
    inSession("scout", (session) => session.leaveChannel(article)),
  ).rejects.toThrow('Bot "scout" is not subscribed');
});

test("a message to a public channel the bot is outside joins it first", async () => {
  const article = await channel("Article", { open: true });

  await inSession("scout", (session) =>
    session.sendMessage(article, "my take"),
  );

  expect(await botsOf(article)).toEqual([{ bot: "scout", notify: "mentions" }]);
  const { messages } = (await app.query(
    ReadChannel.create({ channelId: article }),
  )) as { messages: { content: string }[] };
  expect(messages.map(({ content }) => content)).toEqual(["my take"]);
});

test("the user's mention adds the bot to a public channel, and its session has the channel's history", async () => {
  const article = await channel("Article", { open: true });
  await say(article, "first comment");

  await say(article, "@scout what do you think?");

  expect(joined()).toEqual([
    { channelId: article, bot: "scout", notify: "mentions" },
  ]);
  const received = app.log.filter((entry) => ChannelMessageReceived.is(entry));
  expect(received.at(-1)!.payload.mentions).toEqual(["scout"]);
  expect(
    app.log.indexOf(received.at(-1)!) >
      app.log.findIndex((entry) => ChannelJoined.is(entry)),
  ).toBe(true);
  expect(started).toHaveLength(1);
  expect(started[0]!.channelId).toBe(article);
  expect(started[0]!.prompt).toContain("first comment");

  started.length = 0;
  await say(article, "@scout and now?");

  expect(joined()).toHaveLength(1);
  expect(started.map(({ bot }) => bot)).toEqual(["scout"]);
});

test("the user's mention adds a bot that left", async () => {
  const article = await channel("Article", { open: true });
  await say(article, "@scout hi");
  await inSession("scout", (session) => session.leaveChannel(article));

  await say(article, "@scout come back");

  expect(await botsOf(article)).toEqual([{ bot: "scout", notify: "mentions" }]);
  expect(joined()).toHaveLength(2);
});

test("in a private channel, a mention of a bot outside it adds and notifies nobody", async () => {
  const planning = await channel("Planning", {
    bots: [{ bot: "critic", notify: "mentions" }],
  });

  await say(planning, "@scout are you there?");

  expect(joined()).toEqual([]);
  expect(started).toEqual([]);
  expect(await botsOf(planning)).toEqual([
    { bot: "critic", notify: "mentions" },
  ]);
});

test("a bot's mention of a bot outside a public channel adds nobody", async () => {
  const article = await channel("Article", { open: true });
  await say(article, "@scout hi");
  started.length = 0;

  await inSession("scout", (session) =>
    session.sendMessage(article, "@critic over to you"),
  );

  expect(await botsOf(article)).toEqual([{ bot: "scout", notify: "mentions" }]);
  expect(started).toEqual([]);
});
