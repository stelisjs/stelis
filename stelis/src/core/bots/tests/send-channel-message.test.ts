import {
  afterEach,
  beforeEach,
  expect,
  test,
  vi,
  type Mock,
} from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry } from "../../eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  type Envelope,
} from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { createStelisServer } from "../../../adapters/http/express/app.js";
import {
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  CommandRejected,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  SendChannelMessage,
  SendBotReply,
  StopChannel,
  stelisCommands,
} from "../../system/commands/stelis-commands.js";
import type { RunService } from "../../runs/services/run-service.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import { ChannelBoard } from "../services/channel-board.js";
import { ChatService, type ChatSessions } from "../services/chat-service.js";
import { defineDynamicBotTemplate } from "../definitions/dynamic-bot.js";
import { DynamicBotRegistry } from "../services/dynamic-bot-registry.js";
import {
  sendChannelMessageHandler,
  sendBotReplyHandler,
  stopChannelHandler,
} from "../handlers/chat-handlers.js";

const template = defineDynamicBotTemplate({
  name: "plain",
  configurable: {},
  newSession: "true",
});

const sessions: ChatSessions = {
  received: vi.fn(),
  stopSession: vi.fn(() => true),
  done: () => false,
  status: () => ({ queued: 0 }),
  activity: () => false,
  session: vi.fn(() => undefined),
  onChange: () => () => {},
};

let log: EventLog;
let board: ChannelBoard;
let registry: DynamicBotRegistry;
let service: ChatService;
let router: ReactionRouter;
let warn: Mock<(message: string) => void>;
let appended: Envelope[];
let logged: string[];

beforeEach(async () => {
  vi.mocked(sessions.received).mockReset();
  vi.mocked(sessions.session).mockReset();
  vi.mocked(sessions.stopSession).mockClear();
  warn = vi.fn<(message: string) => void>();
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });
  appended = [];
  logged = [];
  log.subscribe((entry) => appended.push(entry));
  registry = new DynamicBotRegistry({
    log,
    bots: [],
    templates: [template],
    warn,
  });
  await registry.start();
  board = new ChannelBoard({ log, warn });
  await board.start();
  service = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
    router: {
      awaitCommand: (...args) => router.awaitCommand(...args),
      handles: (...args) => router.handles(...args),
    },
    warn,
    sessionFinishedDelayMs: 0,
  });
  router = new ReactionRouter({
    log,
    handlers: [
      sendChannelMessageHandler,
      sendBotReplyHandler,
      stopChannelHandler,
    ],
    host: {
      get chats() {
        return service;
      },
    },
    recordOutput: (_runId, chunk) => logged.push(chunk),
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
    warn,
  });
  await router.start();
  await service.start();
});

afterEach(async () => {
  service.stop();
  await router.stop();
  board.stop();
  registry.stop();
});

const emitted: Emit = async (pending, options) => {
  const [envelope] = await log.append(pending, { origin: "test", ...options });
  return envelope!;
};

const send = async (
  payload: unknown,
  type: string = SendChannelMessage.name,
) => {
  const [command] = await log.append(
    { kind: "command", type, payload },
    { origin: "test" },
  );
  return router.awaitCommand(command!, AbortSignal.timeout(5_000));
};

const delivered = () => {
  const command = appended.findLast((entry) => SendBotReply.is(entry))!;
  return router.awaitCommand(command, AbortSignal.timeout(5_000));
};

test("opens the bot's channel on the first message, reuses it after, and answers with the ids", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const first = await send({ bot: bot.id, content: "hello" });
  expect(first.status).toBe("done");
  const { channelId, messageId } = first.result as {
    channelId: string;
    messageId: string;
  };
  const opened = appended.find((entry) => ChannelOpened.is(entry))!;
  const received = appended.find((entry) => ChannelMessageReceived.is(entry))!;
  expect(opened.payload).toEqual({
    channelId,
    name: "cook",
    bots: [{ bot: bot.id, notify: "all" }],
    direct: true,
  });
  expect(opened.causationId).toBe(first.command.id);
  expect(received.payload).toEqual({
    channelId,
    messageId,
    content: "hello",
    mentions: [],
  });
  expect(received.causationId).toBe(first.command.id);
  expect(received.correlationId).toBe(channelId);
  expect(vi.mocked(sessions.received)).toHaveBeenCalledWith(
    bot.id,
    expect.objectContaining({ channelId, content: "hello", authorId: "user" }),
  );

  const second = await send({ bot: bot.id, content: "again" });
  expect((second.result as { channelId: string }).channelId).toBe(channelId);
  expect(appended.filter((entry) => ChannelOpened.is(entry))).toHaveLength(1);
  expect(warn).not.toHaveBeenCalled();
});

test("a message can name an older channel", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  const newer = await service.open(bot.id);
  const outcome = await send({ channelId, content: "here" });
  expect(outcome).toMatchObject({ status: "done", result: { channelId } });
  expect(service.messages(channelId)).toEqual([
    expect.objectContaining({ authorId: "user", content: "here" }),
  ]);
  expect(service.messages(newer.channelId)).toEqual([]);
});

test("a reply finds its thread's channel, and refuses a root that is missing or a reply", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  const { messageId: root } = await service.receive(channelId, "question");
  await service.open(bot.id);
  const outcome = await send({ bot: bot.id, threadId: root, content: "more" });
  expect(outcome).toMatchObject({ status: "done", result: { channelId } });
  const { messageId: reply } = outcome.result as { messageId: string };
  expect(
    appended.findLast((entry) => ChannelMessageReceived.is(entry))!.payload,
  ).toMatchObject({
    channelId,
    messageId: reply,
    threadId: root,
  });

  for (const payload of [
    { threadId: "missing" },
    { threadId: reply },
    { channelId, threadId: "missing" },
    { channelId, threadId: reply },
  ]) {
    expect(
      await send({ bot: bot.id, content: "lost", ...payload }),
    ).toMatchObject({
      status: "rejected",
    });
  }
  expect(
    appended.filter((entry) => ChannelMessageReceived.is(entry)),
  ).toHaveLength(2);
});

test("stopping a thread stops that thread's session", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  expect(
    await send({ channelId, threadId: "root" }, StopChannel.name),
  ).toMatchObject({
    status: "done",
    result: { stopped: true },
  });
  expect(sessions.stopSession).toHaveBeenCalledExactlyOnceWith(
    channelId,
    "root",
  );
});

test("a bot reply lands in the named channel without notifying its own bot", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  await service.open(bot.id);
  vi.mocked(sessions.session).mockImplementation((runId) =>
    runId === "run-1"
      ? { runId, channelId, bot: bot.id, lastMessageId: "" }
      : undefined,
  );
  const outcome = await send(
    { channelId, runId: "run-1", content: "answer" },
    SendBotReply.name,
  );
  expect(outcome).toMatchObject({
    status: "done",
    result: { channelId, messageId: expect.any(String) },
  });
  expect(outcome.caused).toEqual([
    expect.objectContaining({
      type: ChannelMessageSent.name,
      causationId: outcome.command.id,
      correlationId: channelId,
      runId: "run-1",
      origin: `bot:${bot.id}`,
    }),
  ]);
  expect(service.messages(channelId)).toEqual([
    expect.objectContaining({ authorId: bot.id, content: "answer" }),
  ]);
  expect(sessions.received).not.toHaveBeenCalled();
});

test("rejects replies from a bot not subscribed to the channel, or to an unknown channel", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const other = await registry.create(
    { name: "reader", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    channelId: "another-channel",
    bot: other.id,
    lastMessageId: "",
  });
  const payload = { channelId, runId: "run-1", content: "answer" };
  expect(await send(payload, SendBotReply.name)).toMatchObject({
    status: "rejected",
  });
  expect(
    await send({ ...payload, channelId: "missing" }, SendBotReply.name),
  ).toMatchObject({
    status: "rejected",
  });
  expect(service.messages(channelId)).toEqual([]);
  expect(appended.some((entry) => ChannelMessageSent.is(entry))).toBe(false);
});

test.each([
  {},
  { channelId: "chat" },
  { runId: "run" },
  { channelId: "", runId: "run" },
  { channelId: "chat", runId: "run", notice: "invalid" },
])("refuses replies with invalid required fields: %j", async (fields) => {
  await expect(
    send({ content: "hi", ...fields }, SendBotReply.name),
  ).rejects.toThrow();
  expect(appended).toEqual([]);
});

test("delivers valid attachments and drops invalid ones with a line in the command's log", async () => {
  const bot = await registry.create(
    { name: "reader", template: "plain" },
    emitted,
  );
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
  const received = appended.filter((entry) => ChannelMessageReceived.is(entry));
  expect(received.map((entry) => entry.payload)).toEqual([
    expect.objectContaining({ content: "files", attachments }),
    expect.not.objectContaining({ attachments: expect.anything() }),
  ]);
  expect(
    logged.filter((line) =>
      /invalid attachments; delivering text only/.test(line),
    ),
  ).toHaveLength(1);
});

test("an unknown bot rejects the command", async () => {
  const outcome = await send({ bot: "nobody", content: "hi" });
  expect(outcome).toMatchObject({
    status: "rejected",
    reason: 'Unknown bot "nobody".',
  });
  const rejected = appended.find((entry) => CommandRejected.is(entry))!;
  expect(rejected.payload).toMatchObject({
    commandId: outcome.command.id,
    command: SendChannelMessage.name,
  });
  expect(appended.some((entry) => ChannelOpened.is(entry))).toBe(false);
});

test("the bot's replies carry its id as their author", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.receiveForBot(bot.id, "hi");
  const sessionsWithRun = {
    ...sessions,
    session: () => ({ runId: "run-1", channelId, bot: bot.id }),
  };
  service.stop();
  service = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: registry,
    sessions: sessionsWithRun as unknown as ChatSessions,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
    router,
    warn,
  });
  await service.start();
  await service.reply("run-1", "hello back");
  const { status, command } = await delivered();
  expect(status).toBe("done");
  const sent = appended.find((entry) => ChannelMessageSent.is(entry))!;
  expect(sent.payload).toMatchObject({
    channelId,
    authorId: bot.id,
    content: "hello back",
  });
  expect(command.payload).toMatchObject({ channelId, runId: "run-1" });
  expect(sent.causationId).toBe(command.id);
  expect(sent.runId).toBe("run-1");
  expect(sessions.received).toHaveBeenCalledTimes(1);
});

test("is accepted by /api/commands", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const server = createStelisServer({
    log,
    reactions: router,
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/commands?await=1`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          type: SendChannelMessage.name,
          payload: { bot: bot.id, content: "via http" },
        }),
      },
    );
    expect(response.status).toBe(200);
    const outcome = (await response.json()) as {
      status: string;
      result: { channelId: string };
    };
    expect(outcome.status).toBe("done");
    expect(
      board
        .get(outcome.result.channelId)
        ?.messages.map((message) => message.content),
    ).toEqual(["via http"]);
    const refused = await fetch(`http://127.0.0.1:${port}/api/commands`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ type: "stelis.Other", payload: {} }),
    });
    expect(refused.status).toBe(400);
    expect(
      ((await refused.json()) as { error: { code: string } }).error.code,
    ).toBe("reserved_command_type");
  } finally {
    await server.close();
  }
});

test("reply notices reach history without feeding the bot", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    channelId,
    bot: bot.id,
    lastMessageId: "",
  });
  const outcome = await send(
    {
      channelId,
      runId: "run-1",
      content: "Session finished",
      notice: "session-finished",
    },
    SendBotReply.name,
  );
  expect(outcome.status).toBe("done");
  expect(outcome.caused).toEqual([
    expect.objectContaining({
      type: ChannelMessageSent.name,
      causationId: outcome.command.id,
      payload: expect.objectContaining({ notice: "session-finished" }),
    }),
  ]);
  expect(service.messages(channelId)).toEqual([
    expect.objectContaining({ notice: "session-finished", runId: "run-1" }),
  ]);
  expect(sessions.received).not.toHaveBeenCalled();
});

test("HTTP say answers 202 once the command is saved; a handler rejection stays in the log", async () => {
  const bot = await registry.create(
    { name: "cook", template: "plain" },
    emitted,
  );
  const { channelId } = await service.open(bot.id);
  vi.mocked(sessions.session).mockReturnValue({
    runId: "run-1",
    channelId,
    bot: bot.id,
    lastMessageId: "",
  });
  const status = vi
    .spyOn(sessions, "status")
    .mockReturnValue({ running: "run-1", queued: 0 });
  const server = createStelisServer({
    log,
    runService: {} as RunService,
    chats: service,
  });
  const port = await server.listen(0);
  const post = (path: string, body: unknown) =>
    fetch(`http://127.0.0.1:${port}/api/channels/${channelId}/${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  try {
    const done = await post("done", { runId: "run-1" });
    expect(await done.json()).toEqual({ done: true });
    await vi.waitFor(() =>
      expect(appended.some((entry) => SendBotReply.is(entry))).toBe(true),
    );
    expect((await delivered()).status).toBe("done");
    expect(service.messages(channelId)).toEqual([
      expect.objectContaining({ notice: "session-finished" }),
    ]);
    const sent = await post("say", { runId: "run-1", content: "late reply" });
    expect(sent.status).toBe(202);
    expect(await sent.json()).toEqual({});
    expect((await delivered()).status).toBe("done");
    expect(service.messages(channelId).at(-1)).toMatchObject({
      content: "late reply",
    });
    const sessionOf = service.sessionOf.bind(service);
    const validate = vi.spyOn(service, "sessionOf");
    validate
      .mockImplementationOnce(sessionOf)
      .mockImplementationOnce(sessionOf)
      .mockImplementationOnce(() => {
        throw new Error("session rejected by handler");
      });
    const refused = await post("say", { runId: "run-1", content: "refused" });
    expect(refused.status).toBe(202);
    expect(await delivered()).toMatchObject({
      status: "rejected",
      reason: "session rejected by handler",
    });
    expect(service.messages(channelId)).toHaveLength(2);
    validate.mockRestore();
  } finally {
    status.mockRestore();
    await server.close();
  }
});
