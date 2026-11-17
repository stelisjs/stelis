import { afterEach, beforeEach, expect, test, vi, type Mock } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry } from "../../events/command.js";
import { buildEventRegistry, type Envelope } from "../../events/event.js";
import { EventLog } from "../../events/event-log.js";
import { createStelisServer } from "../../../adapters/http/app.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  CommandRejected,
  ExecuteCliCommand,
  RunAgentSession,
  SendChatMessage,
  SendBotReply,
  stelisCommands,
  stelisEvents,
} from "../../system/stelis-events.js";
import type { RunService } from "../../runs/run-service.js";
import { ReactionRouter } from "../../runs/reaction-router.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService, type ChatSessions } from "../chat-service.js";
import { defineDynamicBotTemplate } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";
import { sendChatMessageHandler, sendBotReplyHandler } from "../send-chat-message.js";

const template = defineDynamicBotTemplate({ name: "plain", configurable: {}, newSession: "true" });

const sessions: ChatSessions = {
  received: vi.fn(),
  nextMessage: async () => undefined,
  stopSession: () => false,
  done: () => false,
  status: () => ({ queued: 0 }),
  activity: () => false,
  session: vi.fn(() => undefined),
  onChange: () => () => {},
};

let log: EventLog;
let board: ChatBoard;
let registry: DynamicBotRegistry;
let service: ChatService;
let router: ReactionRouter;
let warn: Mock<(message: string) => void>;
let appended: Envelope[];

beforeEach(async () => {
  vi.mocked(sessions.received).mockReset();
  vi.mocked(sessions.session).mockReset();
  warn = vi.fn<(message: string) => void>();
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
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions,
    runBoard: { get: () => undefined },
    router: {
      awaitCommand: (...args) => router.awaitCommand(...args),
      handles: (...args) => router.handles(...args),
    },
    warn,
    sessionFinishedDelayMs: 0,
  });
  router = new ReactionRouter({
    log,
    handlers: [sendChatMessageHandler(() => service, warn), sendBotReplyHandler(() => service)],
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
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

const send = async (payload: unknown, type: string = SendChatMessage.name) => {
  const [command] = await log.append({ kind: "command", type, payload }, { origin: "test" });
  return router.awaitCommand(command!, AbortSignal.timeout(5_000));
};

const delivered = () => {
  const command = appended.findLast((entry) => SendBotReply.is(entry))!;
  return router.awaitCommand(command, AbortSignal.timeout(5_000));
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

test("explicit user-to-bot messages can target an older chat", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.open(bot.id);
  const newer = await service.open(bot.id);
  const outcome = await send({ bot: bot.id, chatId, content: "here" });
  expect(outcome).toMatchObject({ status: "done", result: { chatId } });
  expect(service.messages(chatId)).toEqual([
    expect.objectContaining({ from: "user", content: "here" }),
  ]);
  expect(service.messages(newer.chatId)).toEqual([]);
});

test("bot-to-user commands reply in the named chat without feeding the session", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.open(bot.id);
  await service.open(bot.id);
  vi.mocked(sessions.session).mockImplementation((runId) =>
    runId === "run-1" ? { runId, chatId, bot: bot.id, lastMessageId: "" } : undefined,
  );
  const outcome = await send({ chatId, runId: "run-1", content: "answer" }, SendBotReply.name);
  expect(outcome).toMatchObject({
    status: "done",
    result: { chatId, messageId: expect.any(String) },
  });
  expect(outcome.caused).toEqual([
    expect.objectContaining({
      type: ChatMessageSent.name,
      causationId: outcome.command.id,
      correlationId: chatId,
      runId: "run-1",
      origin: `bot:${bot.id}`,
    }),
  ]);
  expect(service.messages(chatId)).toEqual([
    expect.objectContaining({ from: "bot", content: "answer" }),
  ]);
  expect(sessions.received).not.toHaveBeenCalled();
});

test("rejects replies for a session from another chat or an unknown chat", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    chatId: "another-chat",
    bot: bot.id,
    lastMessageId: "",
  });
  const payload = { chatId, runId: "run-1", content: "answer" };
  expect(await send(payload, SendBotReply.name)).toMatchObject({ status: "rejected" });
  expect(await send({ ...payload, chatId: "missing" }, SendBotReply.name)).toMatchObject({
    status: "rejected",
  });
  expect(service.messages(chatId)).toEqual([]);
  expect(appended.some((entry) => ChatMessageSent.is(entry))).toBe(false);
});

test.each([
  {},
  { chatId: "chat" },
  { runId: "run" },
  { chatId: "", runId: "run" },
  { chatId: "chat", runId: "run", notice: "invalid" },
])("refuses replies with invalid required fields: %j", async (fields) => {
  await expect(send({ content: "hi", ...fields }, SendBotReply.name)).rejects.toThrow();
  expect(appended).toEqual([]);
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
  await send({
    bot: bot.id,
    content: "broken",
    attachments: [{ path: "/untrusted" }],
  });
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
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions: sessionsWithRun as unknown as ChatSessions,
    runBoard: { get: () => undefined },
    router,
    warn,
  });
  service.start();
  await service.say(chatId, "run-1", "hello back");
  const { status, command } = await delivered();
  expect(status).toBe("done");
  const sent = appended.find((entry) => ChatMessageSent.is(entry))!;
  expect(sent.payload).toMatchObject({ chatId, bot: bot.id, content: "hello back" });
  expect(command.payload).toMatchObject({ chatId, runId: "run-1" });
  expect(sent.causationId).toBe(command.id);
  expect(sent.runId).toBe("run-1");
  expect(sessions.received).toHaveBeenCalledTimes(1);
});

test("is listed by /api/registry and accepted by /api/commands", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const server = createStelisServer({
    log,
    events: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
    reactions: router,
    runService: {} as RunService,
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
      {
        name: SendBotReply.name,
        schema: expect.objectContaining({ required: ["chatId", "runId", "content"] }),
      },
      {
        name: ExecuteCliCommand.name,
        schema: expect.objectContaining({ required: ["command"] }),
      },
      {
        name: RunAgentSession.name,
        schema: expect.objectContaining({ required: ["sessionType"] }),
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

test("incoming messages reject a chat belonging to another bot", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const other = await registry.create({ name: "reader", template: "plain" });
  const { chatId } = await service.open(bot.id);
  expect(await send({ bot: other.id, chatId, content: "wrong chat" })).toMatchObject({
    status: "rejected",
  });
  expect(service.messages(chatId)).toEqual([]);
});

test("reply notices reach history without feeding the bot", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    chatId,
    bot: bot.id,
    lastMessageId: "",
  });
  const outcome = await send(
    {
      chatId,
      runId: "run-1",
      content: "Session finished",
      notice: "session-finished",
    },
    SendBotReply.name,
  );
  expect(outcome.status).toBe("done");
  expect(outcome.caused).toEqual([
    expect.objectContaining({
      type: ChatMessageSent.name,
      causationId: outcome.command.id,
      payload: expect.objectContaining({ notice: "session-finished" }),
    }),
  ]);
  expect(service.messages(chatId)).toEqual([
    expect.objectContaining({ notice: "session-finished", runId: "run-1" }),
  ]);
  expect(sessions.received).not.toHaveBeenCalled();
});

test("HTTP say answers 202 once the command is saved; a handler rejection stays in the log", async () => {
  const bot = await registry.create({ name: "cook", template: "plain" });
  const { chatId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    chatId,
    bot: bot.id,
    lastMessageId: "",
  });
  const status = vi.spyOn(sessions, "status").mockReturnValue({ running: "run-1", queued: 0 });
  const server = createStelisServer({
    log,
    events: buildEventRegistry(stelisEvents),
    runService: {} as RunService,
    chats: service,
  });
  const port = await server.listen(0);
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${port}/api/chats/${chatId}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const done = await post("done", { runId: "run-1" });
    expect(await done.json()).toEqual({ done: true });
    await vi.waitFor(() => expect(appended.some((entry) => SendBotReply.is(entry))).toBe(true));
    expect((await delivered()).status).toBe("done");
    expect(service.messages(chatId)).toEqual([
      expect.objectContaining({ notice: "session-finished" }),
    ]);
    const sent = await post("say", { runId: "run-1", content: "late reply" });
    expect(sent.status).toBe(202);
    expect(await sent.json()).toEqual({});
    expect((await delivered()).status).toBe("done");
    expect(service.messages(chatId).at(-1)).toMatchObject({ content: "late reply" });
    const validate = vi.spyOn(service, "sessionForChat");
    validate.mockReturnValueOnce({}).mockImplementationOnce(() => {
      throw new Error("session rejected by handler");
    });
    const refused = await post("say", { runId: "run-1", content: "refused" });
    expect(refused.status).toBe(202);
    expect(await delivered()).toMatchObject({
      status: "rejected",
      reason: "session rejected by handler",
    });
    expect(service.messages(chatId)).toHaveLength(2);
    validate.mockRestore();
  } finally {
    status.mockRestore();
    await server.close();
  }
});
