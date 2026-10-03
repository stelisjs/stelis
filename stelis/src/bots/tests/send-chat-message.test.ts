// `stelis.SendChatMessage` through the real router, service, board and
// registry, with the session host replaced by a recorder.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { AttachmentStore } from "../attachment-store.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";
import { buildCommandRegistry } from "../../event-store/command.js";
import { buildEventRegistry, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { createStelisServer } from "../../server/server.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  CommandRejected,
  SendChatMessage,
  stelisCommands,
  stelisEvents,
} from "../../stelisEvents.js";
import type { TaskService } from "../../tasks/task-service.js";
import { WorkflowRouter } from "../../tasks/workflow-router.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService, type ChatSessions } from "../chat-service.js";
import { defineDynamicBotTemplate } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";
import { sendChatMessageHandler } from "../send-chat-message.js";

const template = defineDynamicBotTemplate({ name: "plain", configurable: {}, newSession: "true" });

const sessions: ChatSessions = {
  received: vi.fn(),
  nextMessage: async () => undefined,
  stopSession: () => false,
  done: () => false,
  status: () => ({ queued: 0 }),
  session: () => undefined,
  onChange: () => () => {},
};

let log: EventLog;
let board: ChatBoard;
let registry: DynamicBotRegistry;
let service: ChatService;
let router: WorkflowRouter;
let warn: ReturnType<typeof vi.fn>;
let appended: Envelope[];

beforeEach(async () => {
  vi.mocked(sessions.received).mockReset();
  warn = vi.fn();
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });
  appended = [];
  log.subscribe((entry) => appended.push(entry));
  registry = new DynamicBotRegistry({ log, bots: [], templates: [template], warn });
  await registry.start();
  board = new ChatBoard({ log, warn });
  await board.start();
  service = new ChatService({
    attachments: new AttachmentStore(process.cwd()),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions,
    taskBoard: { get: () => undefined },
    warn,
  });
  router = new WorkflowRouter({
    log,
    workflows: [],
    handlers: [sendChatMessageHandler(() => service, warn)],
    executor: { run: () => Promise.reject(new Error("no steps here")) },
    warn,
  });
  await router.start();
  service.start();
});

afterEach(async () => {
  service.stop();
  await router.stop();
  board.stop();
  registry.stop();
});

const send = async (payload: unknown) => {
  const [command] = await log.append(
    { kind: "command", type: SendChatMessage.name, payload },
    { origin: "test" },
  );
  return router.awaitCommand(command!, AbortSignal.timeout(5_000));
};

test("opens the bot's chat on the first message, reuses it after, and answers with the ids", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const first = await send({ bot: bot.id, content: "hello" });
  expect(first.status).toBe("done");
  const { chatId, messageId } = first.result as { chatId: string; messageId: string };
  const opened = appended.find((entry) => ChatOpened.is(entry))!;
  const received = appended.find((entry) => ChatMessageReceived.is(entry))!;
  expect(opened.payload).toEqual({ chatId, bot: bot.id });
  expect(opened.causationId).toBe(first.command.id);
  expect(received.payload).toEqual({ chatId, bot: bot.id, messageId, content: "hello" });
  expect(received.causationId).toBe(first.command.id);
  expect(received.correlationId).toBe(chatId);
  expect(vi.mocked(sessions.received)).toHaveBeenCalledWith(
    expect.objectContaining({ chatId, content: "hello", from: "user" }),
  );

  const second = await send({ bot: bot.id, content: "again" });
  expect((second.result as { chatId: string }).chatId).toBe(chatId);
  expect(appended.filter((entry) => ChatOpened.is(entry))).toHaveLength(1);
  expect(warn).not.toHaveBeenCalled();
});

test("delivers valid attachments and drops invalid ones with a warning", async () => {
  const bot = await registry.create({ name: "reader", template: "plain" });
  const attachments = [
    {
      attachmentId: "01991234-1234-7000-8000-000000000001",
      filename: "file",
      mediaType: "text/plain",
      size: 5,
    },
  ];
  await send({ bot: bot.id, content: "files", attachments });
  await send({ bot: bot.id, content: "broken", attachments: [{ path: "/untrusted" }] });
  const received = appended.filter((entry) => ChatMessageReceived.is(entry));
  expect(received.map((entry) => entry.payload)).toEqual([
    expect.objectContaining({ content: "files", attachments }),
    expect.not.objectContaining({ attachments: expect.anything() }),
  ]);
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]![0]).toMatch(/invalid attachments; delivering text only/);
});

test("an unknown bot rejects the command", async () => {
  const outcome = await send({ bot: "nobody", content: "hi" });
  expect(outcome).toMatchObject({ status: "rejected", reason: 'Unknown bot "nobody".' });
  const rejected = appended.find((entry) => CommandRejected.is(entry))!;
  expect(rejected.payload).toMatchObject({
    commandId: outcome.command.id,
    command: SendChatMessage.name,
  });
  expect(appended.some((entry) => ChatOpened.is(entry))).toBe(false);
});

test("the bot's replies carry its id beside the chat's", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.receiveForBot(bot.id, "hi");
  const sessionsWithRun = { ...sessions, session: () => ({ chatId, lastMessageId: undefined }) };
  service.stop();
  service = new ChatService({
    attachments: new AttachmentStore(process.cwd()),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions: sessionsWithRun as unknown as ChatSessions,
    taskBoard: { get: () => undefined },
    warn,
  });
  service.start();
  await service.say(chatId, "run-1", "hello back");
  await tick();
  const sent = appended.find((entry) => ChatMessageSent.is(entry))!;
  expect(sent.payload).toMatchObject({ chatId, bot: bot.id, content: "hello back" });
});

test("is listed by /api/registry and accepted by /api/commands", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const server = createStelisServer({
    log,
    events: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
    workflowRouter: router,
    taskService: {} as TaskService,
  });
  const port = await server.listen(0);
  try {
    const listed = (await (await fetch(`http://127.0.0.1:${port}/api/registry`)).json()) as {
      commands: { name: string; schema: { required?: string[] } }[];
    };
    expect(listed.commands).toEqual([
      {
        name: SendChatMessage.name,
        schema: expect.objectContaining({ required: ["bot", "content"] }),
      },
    ]);
    const response = await fetch(`http://127.0.0.1:${port}/api/commands?await=1`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        type: SendChatMessage.name,
        payload: { bot: bot.id, content: "via http" },
      }),
    });
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as { status: string; result: { chatId: string } };
    expect(outcome.status).toBe("done");
    expect(board.get(outcome.result.chatId)?.messages.map((message) => message.content)).toEqual([
      "via http",
    ]);
    const refused = await fetch(`http://127.0.0.1:${port}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "stelis.Other", payload: {} }),
    });
    expect(refused.status).toBe(400);
    expect(((await refused.json()) as { error: { code: string } }).error.code).toBe(
      "reserved_command_type",
    );
  } finally {
    await server.close();
  }
});
