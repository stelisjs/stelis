import { expect, test } from "vite-plus/test";
import {
  buildEventRegistry,
  type Envelope,
  type EventKind,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { ExecuteCliCommand } from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import {
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelToolStarted,
  ChannelTopicSet,
  CommandHandled,
  RunFailed,
  RunStarted,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { chatProjection } from "../projections/chat-projection.js";

const registry = buildEventRegistry(stelisEvents);

async function folded(events: { type: string; payload: unknown }[]) {
  const log = new EventLog({ store: new MemoryStore(), registry });
  let state = chatProjection.initial();
  for (const event of events) {
    const [appended] = await log.append(event, {
      origin: "bot:helper",
      correlationId: "c1",
    });
    state = chatProjection.reduce(state, appended!);
  }
  return state;
}

const opened = ChannelOpened.create({
  channelId: "c1",
  name: "Helper",
  bots: [{ bot: "helper", notify: "all" }],
});
const root = ChannelMessageReceived.create({
  channelId: "c1",
  mentions: [],
  messageId: "root",
  content: "Plan the trip",
});

test("a user's reply carries the message it replies to", async () => {
  const state = await folded([
    opened,
    root,
    ChannelMessageSent.create({
      channelId: "c1",
      authorId: "helper",
      mentions: [],
      messageId: "answer",
      content: "Where to?",
    }),
    ChannelMessageReceived.create({
      channelId: "c1",
      mentions: [],
      messageId: "ask",
      replyTo: "answer",
      content: "Lisbon",
    }),
  ]);

  expect(state.chats.c1!.map(({ id, replyTo }) => ({ id, replyTo }))).toEqual([
    { id: "root", replyTo: undefined },
    { id: "answer", replyTo: undefined },
    { id: "ask", replyTo: "answer" },
  ]);
});

test("a failed run adds its failure to the channel and finishes its running tools", async () => {
  const started = [
    opened,
    root,
    RunStarted.create({
      runId: "main",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { channelId: "c1" },
    }),
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      callId: "main-call",
      tool: "Bash",
      summary: "Bash: npm test",
    }),
  ];
  const running = await folded(started);
  expect(running.running).toEqual({ main: "c1" });

  const after = await folded([
    ...started,
    RunFailed.create({ runId: "main", data: {} }),
  ]);

  expect(after.running).toEqual({});
  expect(
    after.chats.c1!.map(({ id, from, tool, status }) => ({
      id,
      from,
      tool: tool?.status,
      status,
    })),
  ).toEqual([
    { id: "root", from: "user", tool: undefined, status: undefined },
    { id: "main-call", from: "tool", tool: "done", status: undefined },
    {
      id: expect.any(String),
      from: "system",
      tool: undefined,
      status: "failed",
    },
  ]);
});

const inChat = (
  id: string,
  pending: { kind?: EventKind; type: string; payload: unknown },
): Envelope => ({
  kind: "event",
  ...pending,
  id,
  correlationId: "c1",
  origin: "handler:Lint",
  timestamp: new Date(0),
  position: 0,
  streamId: "$all",
});

test("a step whose command tags a chat is in that chat, whatever chat started it", async () => {
  const calling = await folded([
    opened,
    root,
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      callId: "call",
      tool: "Start",
      summary: "Start",
    }),
  ]);
  const tags = { channelId: "c1" };
  const lint = ExecuteCliCommand.create({ command: "pnpm lint", tags });
  const elsewhere = (id: string, pending: Parameters<typeof inChat>[1]) => ({
    ...inChat(id, pending),
    correlationId: "elsewhere",
  });
  const state = [
    inChat("from-chat", lint),
    elsewhere("from-elsewhere", lint),
    elsewhere(
      "handled",
      CommandHandled.create({
        commandId: "from-elsewhere",
        command: ExecuteCliCommand.name,
        result: { exitCode: 0 },
      }),
    ),
  ].reduce(chatProjection.reduce, calling);

  expect(
    state.chats.c1!.flatMap(({ id, step }) =>
      step === undefined ? [] : [{ id, status: step.status }],
    ),
  ).toEqual([
    { id: "from-chat", status: "running" },
    { id: "from-elsewhere", status: "done" },
  ]);
  expect(state.chats.elsewhere).toBeUndefined();
});

test("lists the channels apart from each bot's latest direct message", async () => {
  const issues = {
    channelId: "issues",
    name: "Issues",
    bots: [
      { bot: "project-manager", notify: "all" as const },
      { bot: "issue-router", notify: "mentions" as const },
    ],
  };
  const state = await folded([
    ChannelOpened.create({ ...issues, name: "Old name" }),
    ChannelOpened.create({
      channelId: "dm1",
      name: "Router",
      bots: [{ bot: "issue-router", notify: "all" }],
      direct: true,
    }),
    ChannelOpened.create(issues),
    ChannelOpened.create({
      channelId: "dm2",
      name: "Router",
      bots: [{ bot: "issue-router", notify: "all" }],
      direct: true,
    }),
  ]);

  expect(state.channels).toEqual([issues]);
  expect(state.direct).toEqual({ "issue-router": "dm2" });
  expect(state.bots).toEqual(["project-manager", "issue-router"]);
  expect(Object.keys(state.chats)).toEqual(["issues", "dm1", "dm2"]);
});

test("a public channel's bots follow its joins and leaves", async () => {
  const state = await folded([
    ChannelOpened.create({
      channelId: "article",
      name: "Article",
      bots: [],
      public: true,
    }),
    ChannelJoined.create({
      channelId: "article",
      bot: "scout",
      notify: "mentions",
    }),
    ChannelJoined.create({
      channelId: "article",
      bot: "critic",
      notify: "all",
    }),
    ChannelJoined.create({ channelId: "article", bot: "scout", notify: "all" }),
    ChannelLeft.create({ channelId: "article", bot: "critic" }),
  ]);

  expect(state.channels).toEqual([
    {
      channelId: "article",
      name: "Article",
      bots: [{ bot: "scout", notify: "all" }],
      public: true,
    },
  ]);
  expect(state.bots).toEqual(["scout", "critic"]);
});

test("a channel opened without public is private", async () => {
  const state = await folded([opened, root]);

  expect(state.channels[0]).not.toHaveProperty("public");
  expect(state.channels[0]!.lastMessagePosition).toEqual(expect.any(Number));
});

test("a channel has the topic it was opened with until one is set", async () => {
  const article = ChannelOpened.create({
    channelId: "news-bridge",
    name: "Harbour bridge reopens",
    bots: [],
    public: true,
    topic: "The bridge reopens.",
  });
  const changed = ChannelTopicSet.create({
    channelId: "news-bridge",
    topic: "The bridge closed again.",
  });

  const before = await folded([article]);
  const after = await folded([article, changed]);

  expect(before.channels[0]!.topic).toBe("The bridge reopens.");
  expect(after.channels[0]!.topic).toBe("The bridge closed again.");
});
