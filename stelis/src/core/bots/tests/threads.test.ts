import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import {
  testApp,
  type FakeBotSession,
  type TestApp,
} from "../../../testing/test-app.js";
import { local } from "../../config/definitions/api.js";
import { defineBotTemplate } from "../definitions/bot-template.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatProjection } from "../projections/chat-projection.js";
import {
  CreateChannel,
  ListChannels,
  SendChannelMessage,
  SetSubscription,
  SetThreadStatus,
} from "../../system/commands/stelis-commands.js";
import {
  BotCreated,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSystemMessagePosted,
  ThreadStatusSet,
} from "../../system/events/stelis-events.js";
import type { ChannelSummary } from "../services/chat-service.js";

type Script = (session: FakeBotSession) => unknown;

const BOTS = ["lead", "scout", "critic"];
const scripts: Record<string, Script[]> = {};
const started: { bot: string; channelId: string; prompt: string }[] = [];

function play(bot: string) {
  return async (session: FakeBotSession) => {
    started.push({
      bot,
      channelId: session.channelId,
      prompt: session.prompt,
    });
    await scripts[bot]?.shift()?.(session);
  };
}

const config = {
  api: local({ db: "postgres://unused" }),
  events: {},
  commands: {},
  handlers: [...channelHandlers],
  seedData: BOTS.map((id) =>
    BotCreated.create({ id, name: id, template: "plain", config: {} }),
  ),
  botTemplates: [
    defineBotTemplate({ name: "plain", configurable: {}, newSession: "plain" }),
  ],
};

let app: TestApp;

beforeEach(async () => {
  for (const bot of BOTS) {
    scripts[bot] = [];
  }
  app = await testApp(config, {
    bots: Object.fromEntries(BOTS.map((bot) => [bot, play(bot)])),
  });
});

afterEach(async () => {
  started.length = 0;
  await app.stop();
});

async function say(
  to: { bot: string } | { channelId: string },
  content = "go",
) {
  await app.send(SendChannelMessage.create({ ...to, content }));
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
  await say({ bot });
  if (outcome === undefined) {
    throw new Error(`${bot}'s session did not run.`);
  }
  if ("error" in outcome) {
    throw outcome.error;
  }
  return outcome.value;
}

async function openThread(
  bots: { bot: string; notify: "all" | "mentions" }[],
  message = "Check main.tex against refs.bib.",
) {
  const opened = await inSession("lead", async (session) => ({
    from: session.channelId,
    outcome: await session.thread("openThread", {
      name: "Check main.tex",
      message,
      bots,
    }),
  }));
  expect(opened.outcome).toMatchObject({ status: "done" });
  const { channelId } = opened.outcome.result as { channelId: string };
  return { channelId, from: opened.from };
}

const threadOf = (channelId: string) =>
  app
    .state(chatProjection)
    .channels.find((each) => each.channelId === channelId)?.thread;

test("a bot opens a thread from its channel: the bots it names are in it, and the first message starts the ones notified of all", async () => {
  const { channelId, from } = await openThread([
    { bot: "scout", notify: "all" },
    { bot: "critic", notify: "mentions" },
  ]);

  expect(
    app.log
      .filter((entry) => ChannelOpened.is(entry) && entry.payload.thread)
      .map((entry) => entry.payload),
  ).toEqual([
    {
      channelId,
      name: "Check main.tex",
      bots: [
        { bot: "scout", notify: "all" },
        { bot: "critic", notify: "mentions" },
        { bot: "lead", notify: "mentions" },
      ],
      thread: { from, by: "lead" },
    },
  ]);
  expect(
    app.log
      .filter(ChannelMessageSent.is)
      .filter(({ payload }) => payload.channelId === channelId)
      .map(({ payload }) => [payload.authorId, payload.content, payload.data]),
  ).toEqual([
    ["lead", "Check main.tex against refs.bib.", { thread: channelId }],
  ]);
  expect(started.map(({ bot, channelId }) => [bot, channelId])).toEqual([
    ["lead", from],
    ["scout", channelId],
  ]);
  expect(started[1]!.prompt).toContain(
    `channel ${channelId} "Check main.tex" is a thread that lead opened from channel ${from}`,
  );
  expect(started[1]!.prompt).toContain(
    "from:lead Check main.tex against refs.bib.",
  );
});

test("a bot that puts itself in the thread works there in a session of its own", async () => {
  const { channelId, from } = await openThread([
    { bot: "lead", notify: "all" },
  ]);

  expect(started.map(({ bot, channelId }) => [bot, channelId])).toEqual([
    ["lead", from],
    ["lead", channelId],
  ]);
  expect(started[1]!.prompt).toContain(
    `is a thread that you opened from channel ${from}`,
  );
});

test("a mention in the first message starts a bot that is notified of mentions only", async () => {
  const { channelId } = await openThread(
    [
      { bot: "scout", notify: "all" },
      { bot: "critic", notify: "mentions" },
    ],
    "Check it, and @critic reads along.",
  );

  expect(
    started
      .filter((session) => session.channelId === channelId)
      .map(({ bot }) => bot)
      .sort(),
  ).toEqual(["critic", "scout"]);
});

test("what the user writes in a thread starts its bots as in any channel", async () => {
  const { channelId } = await openThread([
    { bot: "scout", notify: "all" },
    { bot: "critic", notify: "mentions" },
  ]);
  started.length = 0;

  await say({ channelId }, "And the abstract?");

  expect(started.map(({ bot }) => bot)).toEqual(["scout"]);
});

test("the work a bot reports as finished in a thread reaches the bot that opened it, where it opened it", async () => {
  scripts["scout"]!.push((session) =>
    session.say("Three passages flagged.", { done: true }),
  );
  const { channelId, from } = await openThread([
    { bot: "scout", notify: "all" },
  ]);

  expect(
    app.log
      .filter(
        (entry) =>
          ChannelSystemMessagePosted.is(entry) &&
          entry.payload.data?.["thread"] === channelId,
      )
      .map((entry) => entry.payload),
  ).toMatchObject([
    {
      channelId: from,
      content: `scout reports the work in thread "Check main.tex" (channel ${channelId}) as finished:\n\nThree passages flagged.`,
      mentions: ["lead"],
    },
  ]);
  expect(started.map(({ bot, channelId }) => [bot, channelId])).toEqual([
    ["lead", from],
    ["scout", channelId],
    ["lead", from],
  ]);
});

test("a message that is not marked done is not reported", async () => {
  scripts["scout"]!.push((session) => session.say("Which file do you mean?"));
  const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);

  expect(
    app.log.some(
      (entry) =>
        ChannelSystemMessagePosted.is(entry) &&
        entry.payload.data?.["thread"] === channelId,
    ),
  ).toBe(false);
});

test("a thread opens no thread of its own", async () => {
  let outcome;
  scripts["scout"]!.push(async (session) => {
    outcome = await session.thread("openThread", {
      name: "Deeper",
      message: "More.",
      bots: [{ bot: "critic", notify: "all" }],
    });
  });
  await openThread([{ bot: "scout", notify: "all" }]);

  expect(outcome).toMatchObject({
    status: "rejected",
    reason: "A thread opens no thread of its own.",
  });
});

test("refuses a bot that does not exist", async () => {
  const outcome = await inSession("lead", (session) =>
    session.thread("openThread", {
      name: "Check",
      message: "Check it.",
      bots: [{ bot: "nobody", notify: "all" }],
    }),
  );

  expect(outcome).toMatchObject({
    status: "rejected",
    reason: 'Unknown bot "nobody".',
  });
  expect(
    app.log.some((entry) => ChannelOpened.is(entry) && entry.payload.thread),
  ).toBe(false);
});

test("a bot in the thread sets its status and says where the work stands", async () => {
  scripts["scout"]!.push((session) =>
    session.thread("setThreadStatus", {
      status: "open",
      summary: "2 of 3 sections checked",
    }),
  );
  const { channelId, from } = await openThread([
    { bot: "scout", notify: "all" },
  ]);

  expect(threadOf(channelId)).toEqual({
    from,
    by: "lead",
    status: "open",
    summary: "2 of 3 sections checked",
  });

  const resolved = await inSession("lead", (session) =>
    session.thread("setThreadStatus", {
      channelId,
      status: "resolved",
      summary: "3 passages flagged in main.tex",
    }),
  );

  expect(resolved).toMatchObject({ status: "done" });
  expect(threadOf(channelId)).toMatchObject({
    status: "resolved",
    summary: "3 passages flagged in main.tex",
  });
});

test("a status without a summary keeps the summary the thread has", async () => {
  const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);
  await app.send(
    SetThreadStatus.create({ channelId, status: "open", summary: "Halfway" }),
  );

  await app.send(SetThreadStatus.create({ channelId, status: "resolved" }));

  expect(threadOf(channelId)).toMatchObject({
    status: "resolved",
    summary: "Halfway",
  });
});

test("what the user writes in a resolved thread opens it again", async () => {
  const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);
  await app.send(SetThreadStatus.create({ channelId, status: "resolved" }));

  await say({ channelId }, "One more thing.");

  expect(threadOf(channelId)).toMatchObject({ status: "open" });
  expect(
    app.log
      .filter((entry) => ThreadStatusSet.is(entry))
      .map(({ payload }) => payload.status),
  ).toEqual(["resolved", "open"]);
});

test("a bot sets the status only of a thread it is in", async () => {
  const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);

  const outcome = await inSession("critic", (session) =>
    session.thread("setThreadStatus", { channelId, status: "resolved" }),
  );

  expect(outcome).toMatchObject({
    status: "rejected",
    reason: `Bot "critic" is not subscribed to channel "${channelId}".`,
  });
});

test("a channel that is no thread has no status", async () => {
  const created = await app.send(
    CreateChannel.create({ name: "research", bots: [] }),
  );
  const { channelId } = created.result as { channelId: string };

  expect(
    await app.send(SetThreadStatus.create({ channelId, status: "resolved" })),
  ).toMatchObject({
    status: "rejected",
    reason: `Channel "${channelId}" is not a thread.`,
  });
});

test("the bot that opened a thread adds a bot to it, changes how one is notified and takes one out", async () => {
  const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);
  const botsOf = async () => {
    const { channels } = (await app.query(ListChannels.create({}))) as {
      channels: ChannelSummary[];
    };
    return channels.find((each) => each.channelId === channelId)!.bots;
  };

  await inSession("lead", async (session) => {
    await session.thread("setSubscription", {
      channelId,
      bot: "critic",
      notify: "all",
    });
    await session.thread("setSubscription", {
      channelId,
      bot: "scout",
      notify: "mentions",
    });
  });

  expect(await botsOf()).toEqual([
    { bot: "scout", notify: "mentions" },
    { bot: "lead", notify: "mentions" },
    { bot: "critic", notify: "all" },
  ]);

  await inSession("lead", (session) =>
    session.thread("setSubscription", {
      channelId,
      bot: "scout",
      notify: "off",
    }),
  );

  expect(await botsOf()).toEqual([
    { bot: "lead", notify: "mentions" },
    { bot: "critic", notify: "all" },
  ]);
});

test("a bot sets subscriptions only in a thread it opened", async () => {
  let outcome;
  scripts["scout"]!.push(async (session) => {
    outcome = await session.thread("setSubscription", {
      channelId: session.channelId,
      bot: "critic",
      notify: "all",
    });
  });
  await openThread([{ bot: "scout", notify: "all" }]);

  expect(outcome).toMatchObject({
    status: "rejected",
    reason: "A bot sets subscriptions only in a thread it opened.",
  });
});

test("the app sets subscriptions in any channel but a direct message", async () => {
  const created = await app.send(
    CreateChannel.create({ name: "research", bots: [] }),
  );
  const { channelId } = created.result as { channelId: string };

  expect(
    await app.send(
      SetSubscription.create({ channelId, bot: "scout", notify: "all" }),
    ),
  ).toMatchObject({ status: "done" });

  const direct = await inSession("lead", (session) => session.channelId);
  expect(
    await app.send(
      SetSubscription.create({
        channelId: direct,
        bot: "scout",
        notify: "all",
      }),
    ),
  ).toMatchObject({
    status: "rejected",
    reason: "A direct message keeps its one bot.",
  });
});

test("a bot's list of channels says which are threads", async () => {
  const { channelId, from } = await openThread([
    { bot: "scout", notify: "all" },
  ]);

  const channels = await inSession("lead", (session) => session.listChannels());

  expect(channels.find((each) => each.channelId === channelId)).toMatchObject({
    name: "Check main.tex",
    joined: true,
    thread: { from, by: "lead", status: "open" },
  });
});

test("the chat has the thread where it was opened, and when its latest message came", async () => {
  const { channelId, from } = await openThread([
    { bot: "scout", notify: "all" },
  ]);

  const chats = app.state(chatProjection);

  expect(chats.chats[from]!.filter((entry) => entry.thread)).toMatchObject([
    {
      from: "bot",
      authorId: "lead",
      text: "Check main.tex",
      thread: channelId,
    },
  ]);
  expect(
    chats.channels.find((each) => each.channelId === channelId),
  ).toMatchObject({
    name: "Check main.tex",
    thread: { from, by: "lead", status: "open" },
    lastMessageAt: expect.any(String),
  });
});
