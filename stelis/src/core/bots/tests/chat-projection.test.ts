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
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelToolFinished,
  ChannelToolStarted,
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

test("thread replies and their tool calls carry the thread's root message id", async () => {
  const state = await folded([
    opened,
    root,
    ChannelMessageReceived.create({
      channelId: "c1",
      mentions: [],
      messageId: "ask",
      threadId: "root",
      content: "Which dates?",
    }),
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      threadId: "root",
      callId: "call",
      tool: "Read",
      summary: "Read: calendar",
    }),
    ChannelMessageSent.create({
      channelId: "c1",
      authorId: "helper",
      mentions: [],
      messageId: "answer",
      threadId: "root",
      content: "Next week",
    }),
  ]);

  expect(state.chats.c1!.map(({ id, threadId }) => ({ id, threadId }))).toEqual(
    [
      { id: "root", threadId: undefined },
      { id: "ask", threadId: "root" },
      { id: "call", threadId: "root" },
      { id: "answer", threadId: "root" },
    ],
  );
});

test("a failed thread run adds its failure to the thread and finishes only that thread's tools", async () => {
  const started = [
    opened,
    root,
    RunStarted.create({
      runId: "main",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { channelId: "c1" },
    }),
    RunStarted.create({
      runId: "thread",
      runType: BOT_SESSION_RUN_TYPE,
      tags: { channelId: "c1", threadId: "root" },
    }),
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      callId: "main-call",
      tool: "Bash",
      summary: "Bash: npm test",
    }),
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      threadId: "root",
      callId: "thread-call",
      tool: "Read",
      summary: "Read: calendar",
    }),
  ];
  const running = await folded(started);
  expect(running.threadRuns).toEqual({ thread: "root" });

  const after = await folded([
    ...started,
    RunFailed.create({ runId: "thread", data: {} }),
  ]);

  expect(after.threadRuns).toEqual({});
  expect(after.running).toEqual({ main: "c1" });
  expect(
    after.chats.c1!.map(({ id, from, tool, status, threadId }) => ({
      id,
      from,
      tool: tool?.status,
      status,
      threadId,
    })),
  ).toEqual([
    {
      id: "root",
      from: "user",
      tool: undefined,
      status: undefined,
      threadId: undefined,
    },
    {
      id: "main-call",
      from: "tool",
      tool: "running",
      status: undefined,
      threadId: undefined,
    },
    {
      id: "thread-call",
      from: "tool",
      tool: "done",
      status: undefined,
      threadId: "root",
    },
    {
      id: expect.any(String),
      from: "system",
      tool: undefined,
      status: "failed",
      threadId: "root",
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

test("a step started while a thread's tool call runs is in that thread, and one started after the call ended is at the top level", async () => {
  const calling = await folded([
    opened,
    root,
    ChannelToolStarted.create({
      channelId: "c1",
      bot: "helper",
      threadId: "root",
      callId: "call",
      tool: "Lint",
      summary: "Lint",
    }),
  ]);
  const lint = ExecuteCliCommand.create({ command: "pnpm lint" });
  const state = [
    inChat("during", lint),
    inChat(
      "ended",
      ChannelToolFinished.create({
        channelId: "c1",
        bot: "helper",
        callId: "call",
      }),
    ),
    inChat("after", lint),
  ].reduce(chatProjection.reduce, calling);

  expect(
    state.chats.c1!.flatMap(({ id, threadId, step }) =>
      step === undefined ? [] : [{ id, threadId, step }],
    ),
  ).toEqual([
    {
      id: "during",
      threadId: "root",
      step: {
        id: "during",
        kind: "command",
        name: "pnpm lint",
        status: "running",
      },
    },
    {
      id: "after",
      threadId: undefined,
      step: {
        id: "after",
        kind: "command",
        name: "pnpm lint",
        status: "running",
      },
    },
  ]);
});

test("a step whose command tags a chat and a thread is in that thread, whatever chat started it and whatever tool call runs", async () => {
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
  const tags = { channelId: "c1", threadId: "root" };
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
    state.chats.c1!.flatMap(({ id, threadId, step }) =>
      step === undefined ? [] : [{ id, threadId, status: step.status }],
    ),
  ).toEqual([
    { id: "from-chat", threadId: "root", status: "running" },
    { id: "from-elsewhere", threadId: "root", status: "done" },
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

  expect(state.channels).toEqual([{ ...issues, workflows: [] }]);
  expect(state.direct).toEqual({ "issue-router": "dm2" });
  expect(state.bots).toEqual(["project-manager", "issue-router"]);
  expect(Object.keys(state.chats)).toEqual(["issues", "dm1", "dm2"]);
});
