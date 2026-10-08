import { expect, test } from "vitest";
import {
  BOT_SESSION_TASK_TYPE,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  TaskDispatched,
  TaskSucceeded,
  WorkflowFailed,
  WorkflowSucceeded,
  type Envelope,
} from "stelisjs/react";
import { testLog } from "stelisjs/testing";
import { BOT, chat, initial } from "../chat.ts";

const fold = (events: Envelope[]) => events.reduce(chat, initial);

const opened = (log: ReturnType<typeof testLog>, chatId: string, bot = BOT) =>
  log(ChatOpened.create({ chatId, bot }));

test("messages in both directions land in the open chat, oldest first", () => {
  const log = testLog();

  const state = fold([
    opened(log, "c-1"),
    log(ChatMessageReceived.create({ chatId: "c-1", bot: BOT, messageId: "m-1", content: "hi" })),
    log(ChatMessageSent.create({ chatId: "c-1", bot: BOT, messageId: "m-2", content: "hello" })),
  ]);

  expect(state.chatId).toBe("c-1");
  expect(state.entries.map((entry) => [entry.from, entry.text])).toEqual([
    ["user", "hi"],
    ["bot", "hello"],
  ]);
});

test("a newer chat replaces the older one; other bots' chats are ignored", () => {
  const log = testLog();

  const state = fold([
    opened(log, "c-1"),
    log(ChatMessageReceived.create({ chatId: "c-1", bot: BOT, messageId: "m-1", content: "old" })),
    opened(log, "c-2"),
    opened(log, "c-3", "someone-else"),
    log(ChatMessageReceived.create({ chatId: "c-1", bot: BOT, messageId: "m-2", content: "late" })),
  ]);

  expect(state.chatId).toBe("c-2");
  expect(state.entries).toEqual([]);
});

test("a session dispatched under the chat runs until its task ends", () => {
  const log = testLog();
  const open = opened(log, "c-1");

  const dispatched = fold([
    open,
    log(
      TaskDispatched.create({
        taskId: "s-1",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: BOT, chatId: "c-1", command: "claude ..." },
      }),
      { correlationId: "c-1" },
    ),
  ]);
  expect(dispatched.sessions).toEqual([{ taskId: "s-1", running: true }]);

  const ended = fold([
    open,
    log(
      TaskDispatched.create({
        taskId: "s-1",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: BOT, chatId: "c-1", command: "claude ..." },
      }),
      { correlationId: "c-1" },
    ),
    log(TaskSucceeded.create({ taskId: "s-1", data: { exitCode: 0 } })),
    log(TaskSucceeded.create({ taskId: "someone-else", data: {} })),
  ]);
  expect(ended.sessions).toEqual([{ taskId: "s-1", running: false }]);
});

test("a tool's outcome under the chat is a system line; another story's is not", () => {
  const log = testLog();

  const state = fold([
    opened(log, "c-1"),
    log(
      WorkflowSucceeded.create({
        workflowId: "w-1",
        name: "summarizeNotes",
        result: { summary: "quiet" },
      }),
      { correlationId: "c-1" },
    ),
    log(WorkflowFailed.create({ workflowId: "w-2", name: "summarizeNotes", reason: "no notes" }), {
      correlationId: "c-1",
    }),
    log(WorkflowSucceeded.create({ workflowId: "w-3", name: "noteOnTick" }), {
      correlationId: "tick",
    }),
  ]);

  expect(state.entries.map((entry) => [entry.from, entry.text])).toEqual([
    ["system", 'summarizeNotes succeeded: {"summary":"quiet"}'],
    ["system", "summarizeNotes failed: no notes"],
  ]);
});

test("completion metadata survives replay without synthesizing another entry or ending a newer Run", () => {
  const log = testLog();
  const state = fold([
    opened(log, "c-1"),
    log(
      TaskDispatched.create({
        taskId: "old",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: BOT, chatId: "c-1" },
      }),
      { correlationId: "c-1" },
    ),
    log(TaskSucceeded.create({ taskId: "old", data: {} })),
    log(
      TaskDispatched.create({
        taskId: "new",
        taskType: BOT_SESSION_TASK_TYPE,
        input: { bot: BOT, chatId: "c-1" },
      }),
      { correlationId: "c-1" },
    ),
    log(
      ChatMessageSent.create({
        bot: BOT,
        chatId: "c-1",
        messageId: "notice",
        content: "Session finished",
        notice: "session-finished",
      }),
      { taskId: "old" },
    ),
  ]);
  expect(state.entries).toEqual([
    expect.objectContaining({
      id: "notice",
      from: "bot",
      text: "Session finished",
      notice: "session-finished",
      taskId: "old",
    }),
  ]);
  expect(state.sessions).toEqual([
    { taskId: "old", running: false },
    { taskId: "new", running: true },
  ]);
});
