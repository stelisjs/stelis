import { afterEach, beforeEach, describe, expect, test } from "vite-plus/test";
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
  ChannelMessageReceived,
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

describe("forwarding what the user wrote", () => {
  const messagesIn = (channelId: string) =>
    app.log.flatMap((entry) =>
      (ChannelMessageReceived.is(entry) || ChannelMessageSent.is(entry)) &&
      entry.payload.channelId === channelId
        ? [entry.payload]
        : [],
    );
  const idOf = (session: FakeBotSession, content: string) =>
    session
      .getMessages(session.channelId, 50)
      .find((message) => message.content === content)!.messageId;

  async function asLead(
    content: string,
    script: (session: FakeBotSession) => unknown,
  ) {
    let outcome: unknown;
    scripts["lead"]!.push(async (session) => {
      outcome = await script(session);
    });
    await say({ bot: "lead" }, content);
    return outcome;
  }

  async function forwarded(
    content: string,
    input: { message?: string; notify?: "all" | "mentions" } = {},
  ) {
    let from = "";
    const outcome = await asLead(content, (session) => {
      from = session.channelId;
      return session.thread("openThread", {
        name: "Check main.tex",
        forward: [idOf(session, content)],
        bots: [{ bot: "scout", notify: input.notify ?? "all" }],
        ...(input.message === undefined ? {} : { message: input.message }),
      });
    });
    expect(outcome).toMatchObject({ status: "done" });
    const { channelId } = (outcome as { result: { channelId: string } }).result;
    return { channelId, from };
  }

  const promptsIn = (channelId: string) =>
    started.filter((session) => session.channelId === channelId);

  test("a prompt names the user's messages by id, which is what a bot forwards", async () => {
    await asLead("Check main.tex", () => {});

    const { messageId } = app.log.find(ChannelMessageReceived.is)!.payload;
    expect(started[0]!.prompt).toContain(
      `from:user (message "${messageId}") Check main.tex`,
    );
  });

  test("a thread starts with the user's message in the user's name, and then what the bot adds", async () => {
    const { channelId, from } = await forwarded("Is the intro right?", {
      message: "The intro is in main.tex.",
    });

    const original = messagesIn(from)[0]!;
    const [copy, note] = messagesIn(channelId);
    expect(original.content).toBe("Is the intro right?");
    expect(copy).toMatchObject({
      content: "Is the intro right?",
      forwarded: {
        channelId: from,
        messageId: original.messageId,
        by: "lead",
        last: note!.messageId,
      },
    });
    expect(note).toMatchObject({
      authorId: "lead",
      content: "The intro is in main.tex.",
      data: { thread: channelId },
    });
    expect(promptsIn(channelId)).toHaveLength(1);
    expect(promptsIn(channelId)[0]!.prompt).toContain(
      `new messages in channel ${channelId}\n    from:user (forwarded by lead) Is the intro right?\n    from:lead The intro is in main.tex.\n`,
    );
    expect(promptsIn(channelId)[0]!.prompt).toContain(
      "a message from:user is in the user's own words, also one that lead forwarded",
    );
  });

  test("a thread can start with the user's message alone", async () => {
    const { channelId } = await forwarded("Check main.tex");

    expect(messagesIn(channelId)).toHaveLength(1);
    expect(promptsIn(channelId).map(({ bot }) => bot)).toEqual(["scout"]);
  });

  test("a thread does not start with nothing", async () => {
    const outcome = await asLead("Check main.tex", (session) =>
      session.thread("openThread", {
        name: "Check",
        bots: [{ bot: "scout", notify: "all" }],
      }),
    );

    expect(outcome).toMatchObject({
      status: "rejected",
      reason:
        "A thread starts with the user's messages, a message of yours or both.",
    });
  });

  test("several messages and a note start one session, oldest first", async () => {
    const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);
    await asLead("Only the abstract.", () => {});
    started.length = 0;

    const outcome = await asLead("And skip the notes.", (session) =>
      session.thread("forwardMessages", {
        channelId,
        forward: [
          idOf(session, "And skip the notes."),
          idOf(session, "Only the abstract."),
        ],
        message: "Narrower than before.",
      }),
    );

    expect(outcome).toMatchObject({ status: "done" });
    expect(promptsIn(channelId)).toHaveLength(1);
    expect(promptsIn(channelId)[0]!.prompt).toContain(
      `new messages in channel ${channelId}\n    from:user (forwarded by lead) Only the abstract.\n    from:user (forwarded by lead) And skip the notes.\n    from:lead Narrower than before.\n`,
    );
  });

  test("a forwarded message keeps its attachments and opens a resolved thread again", async () => {
    const { channelId } = await openThread([{ bot: "scout", notify: "all" }]);
    await app.send(SetThreadStatus.create({ channelId, status: "resolved" }));
    const [file] = await app.attachments.write([
      {
        filename: "intro.png",
        mediaType: "image/png",
        open: async () =>
          (async function* () {
            yield new Uint8Array([1, 2, 3]);
          })(),
      },
    ]);
    let outcome;
    scripts["lead"]!.push(async (session) => {
      outcome = await session.thread("forwardMessages", {
        channelId,
        forward: [idOf(session, "Like this")],
      });
    });

    await app.send(
      SendChannelMessage.create({
        bot: "lead",
        content: "Like this",
        attachments: [file],
      }),
    );
    await app.settled();

    expect(outcome).toMatchObject({ status: "done" });
    expect(messagesIn(channelId).at(-1)).toMatchObject({
      content: "Like this",
      attachments: [file],
    });
    expect(threadOf(channelId)).toMatchObject({ status: "open" });
  });

  test("a bot notified of mentions only is started by one in a forwarded message, and the bot that forwards is not", async () => {
    const { channelId } = await forwarded("@scout and @lead, check it", {
      notify: "mentions",
    });

    expect(promptsIn(channelId).map(({ bot }) => bot)).toEqual(["scout"]);
  });

  test("the conversation has one line for what was forwarded to an open thread, and the thread says where it was written", async () => {
    const { channelId, from } = await forwarded("Check main.tex");
    await asLead("And the abstract", (session) =>
      session.thread("forwardMessages", {
        channelId,
        forward: [idOf(session, "And the abstract")],
        message: "It is at the top.",
      }),
    );

    const { chats } = app.state(chatProjection);
    expect(chats[from]!.filter((entry) => entry.thread)).toMatchObject([
      { text: "Check main.tex", thread: channelId },
      { text: "Check main.tex", thread: channelId, forwards: true },
    ]);
    expect(chats[from]!.find((entry) => entry.forwards)?.authorId).toBe("lead");
    expect(
      chats[channelId]!.filter((entry) => entry.from === "user"),
    ).toMatchObject([
      { text: "Check main.tex", forwarded: { channelId: from } },
      { text: "And the abstract", forwarded: { channelId: from } },
    ]);
  });

  test.each([
    [
      "a message that is not the user's",
      (session: FakeBotSession) =>
        session
          .getMessages(session.channelId, 50)
          .find(({ authorId }) => authorId === "lead")!.messageId,
      /is not the user's/,
    ],
    [
      "a message of another channel",
      () => "elsewhere",
      /is not in the channel the thread is opened from/,
    ],
    [
      "a message the thread has",
      (session: FakeBotSession) => idOf(session, "Check main.tex"),
      /is already in the thread/,
    ],
  ])("refuses to forward %s", async (_, pick, reason) => {
    const { channelId } = await forwarded("Check main.tex");
    await asLead("Anything?", (session) => session.say("On it."));
    const before = messagesIn(channelId).length;

    const outcome = await asLead("Go on", (session) =>
      session.thread("forwardMessages", {
        channelId,
        forward: [pick(session)],
      }),
    );

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: expect.stringMatching(reason),
    });
    expect(messagesIn(channelId)).toHaveLength(before);
  });

  test("a bot forwards only to a thread it opened", async () => {
    const { channelId } = await forwarded("Check main.tex");
    let outcome;
    scripts["scout"]!.push(async (session) => {
      outcome = await session.thread("forwardMessages", {
        channelId,
        forward: [idOf(session, "Hello")],
      });
    });

    await say({ bot: "scout" }, "Hello");

    expect(outcome).toMatchObject({
      status: "rejected",
      reason: "A bot forwards messages only to a thread it opened.",
    });
  });
});
