import { afterEach, beforeEach, expect, test, vi, type Mock } from "vite-plus/test";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildCommandRegistry, buildQueryRegistry } from "../../events/command.js";
import { buildEventRegistry, type Envelope } from "../../events/event.js";
import { EventLog } from "../../events/event-log.js";
import { createLogGetState } from "../../events/get-state.js";
import { Queries } from "../../events/queries.js";
import { HANDLER_ORIGIN_PREFIX } from "../../runs/reaction.js";
import { ReactionRouter } from "../../runs/reaction-router.js";
import {
  AssignChannelBots,
  ChannelBotsAssigned,
  ChannelCreated,
  ChannelDeleted,
  ChannelMessageReceived,
  ChatOpened,
  CreateChannel,
  DeleteChannel,
  ListChannels,
  ReadChannel,
  SendChannelMessage,
  SendChatMessage,
  stelisCommands,
  stelisEvents,
  stelisQueries,
} from "../../system/stelis-events.js";
import { ChatBoard } from "../chat-board.js";
import { channelHandlers } from "../channel-handlers.js";
import { ChatService, type ChatSessions } from "../chat-service.js";
import { defineDynamicBotTemplate } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";
import { sendBotReplyHandler, sendChatMessageHandler } from "../send-chat-message.js";

const template = defineDynamicBotTemplate({ name: "plain", configurable: {}, newSession: "true" });

const sessions: ChatSessions = {
  received: vi.fn(),
  nextMessage: async () => undefined,
  stopSession: vi.fn(() => true),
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
  vi.mocked(sessions.stopSession).mockClear();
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
    warn,
  });
  router = new ReactionRouter({
    log,
    handlers: [
      sendChatMessageHandler(() => service, warn),
      sendBotReplyHandler(() => service),
      ...channelHandlers(() => service, warn),
    ],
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

const send = async (type: string, payload: unknown) => {
  const [command] = await log.append({ kind: "command", type, payload }, { origin: "test" });
  return router.awaitCommand(command!, AbortSignal.timeout(5_000));
};

const bots = async (...names: string[]) => {
  const ids: string[] = [];
  for (const name of names) {
    ids.push((await registry.create({ name, template: "plain" })).id);
  }
  return ids;
};

const createChannel = async (name: string, members: string[]) => {
  const outcome = await send(CreateChannel.name, { name, bots: members });
  expect(outcome.status).toBe("done");
  return (outcome.result as { channelId: string }).channelId;
};

test("creates a channel with each bot once, written by the handler", async () => {
  const [cook, reader] = await bots("cook", "reader");
  const outcome = await send(CreateChannel.name, { name: " kitchen ", bots: [cook, reader, cook] });
  expect(outcome.status).toBe("done");
  const { channelId } = outcome.result as { channelId: string };
  const created = appended.find((entry) => ChannelCreated.is(entry))!;
  expect(created.payload).toEqual({ channelId, name: "kitchen", bots: [cook, reader] });
  expect(created.origin).toBe(`${HANDLER_ORIGIN_PREFIX}${CreateChannel.name}`);
  expect(created.causationId).toBe(outcome.command.id);
  expect(service.channel(channelId)).toMatchObject({ name: "kitchen", bots: [cook, reader] });
});

test("refuses a name a live channel has, until that channel is deleted", async () => {
  const [cook] = await bots("cook");
  const channelId = await createChannel("kitchen", [cook!]);
  expect(await send(CreateChannel.name, { name: "kitchen", bots: [] })).toMatchObject({
    status: "rejected",
    reason: 'Channel "kitchen" already exists.',
  });
  await send(DeleteChannel.name, { channelId });
  expect(await send(CreateChannel.name, { name: "kitchen", bots: [] })).toMatchObject({
    status: "done",
  });
});

test("refuses unknown bots when creating or assigning", async () => {
  const [cook] = await bots("cook");
  expect(await send(CreateChannel.name, { name: "kitchen", bots: [cook, "nobody"] })).toMatchObject(
    { status: "rejected", reason: 'Unknown bot "nobody".' },
  );
  const channelId = await createChannel("kitchen", [cook!]);
  expect(await send(AssignChannelBots.name, { channelId, bots: ["nobody"] })).toMatchObject({
    status: "rejected",
    reason: 'Unknown bot "nobody".',
  });
  expect(service.channel(channelId).bots).toEqual([cook]);
});

test("assigning replaces the bot list, and emits nothing when it is unchanged", async () => {
  const [cook, reader] = await bots("cook", "reader");
  const channelId = await createChannel("kitchen", [cook!]);
  const replaced = await send(AssignChannelBots.name, { channelId, bots: [reader, reader] });
  expect(replaced).toMatchObject({ status: "done", result: { channelId, bots: [reader] } });
  expect(service.channel(channelId).bots).toEqual([reader]);
  const unchanged = await send(AssignChannelBots.name, { channelId, bots: [reader] });
  expect(unchanged).toMatchObject({ status: "done", caused: [] });
  expect(appended.filter((entry) => ChannelBotsAssigned.is(entry))).toHaveLength(1);
});

test("unknown channels reject every channel command", async () => {
  for (const [type, payload] of [
    [AssignChannelBots.name, { channelId: "missing", bots: [] }],
    [DeleteChannel.name, { channelId: "missing" }],
    [SendChannelMessage.name, { channelId: "missing", content: "hi" }],
  ] as const) {
    expect(await send(type, payload)).toMatchObject({
      status: "rejected",
      reason: 'Unknown channel "missing".',
    });
  }
});

test("a message reaches each bot once, through its own member chat", async () => {
  const [cook, reader] = await bots("cook", "reader");
  const channelId = await createChannel("kitchen", [cook!, reader!]);
  const first = await send(SendChannelMessage.name, { channelId, content: "dinner?" });
  expect(first.status).toBe("done");
  const { messageId, chatIds } = first.result as { messageId: string; chatIds: string[] };

  const opened = appended.filter((entry) => ChatOpened.is(entry));
  expect(opened.map((entry) => entry.payload)).toEqual([
    { chatId: chatIds[0], bot: cook, channelId },
    { chatId: chatIds[1], bot: reader, channelId },
  ]);
  const received = appended.filter((entry) => ChannelMessageReceived.is(entry));
  expect(received).toHaveLength(1);
  expect(received[0]!.payload).toEqual({ channelId, messageId, content: "dinner?", chatIds });
  expect(vi.mocked(sessions.received).mock.calls.map(([message]) => message)).toEqual([
    expect.objectContaining({ chatId: chatIds[0], messageId, from: "user", content: "dinner?" }),
    expect.objectContaining({ chatId: chatIds[1], messageId, from: "user", content: "dinner?" }),
  ]);
  expect(board.eventIdOf(messageId)).toBe(received[0]!.id);

  const second = await send(SendChannelMessage.name, { channelId, content: "now?" });
  expect((second.result as { chatIds: string[] }).chatIds).toEqual(chatIds);
  expect(appended.filter((entry) => ChatOpened.is(entry))).toHaveLength(2);
  expect(service.messages(chatIds[0]!).map((message) => message.content)).toEqual([
    "dinner?",
    "now?",
  ]);
  expect(service.channelMessages(channelId).map((message) => message.content)).toEqual([
    "dinner?",
    "now?",
  ]);
});

test("a channel with no bots refuses messages", async () => {
  const channelId = await createChannel("empty", []);
  expect(await send(SendChannelMessage.name, { channelId, content: "anyone?" })).toMatchObject({
    status: "rejected",
    reason: 'Channel "empty" has no bots.',
  });
});

test("member chats take channel messages only", async () => {
  const [cook] = await bots("cook");
  const channelId = await createChannel("kitchen", [cook!]);
  const sent = await send(SendChannelMessage.name, { channelId, content: "together" });
  const [memberChat] = (sent.result as { chatIds: string[] }).chatIds;
  expect(service.get(memberChat!).channelId).toBe(channelId);

  const direct = await send(SendChatMessage.name, { bot: cook, content: "alone" });
  expect(direct.status).toBe("done");
  expect((direct.result as { chatId: string }).chatId).not.toBe(memberChat);

  expect(
    await send(SendChatMessage.name, { bot: cook, chatId: memberChat, content: "sneak" }),
  ).toMatchObject({
    status: "rejected",
    reason: expect.stringContaining(`belongs to channel "${channelId}"`),
  });
  expect(service.messages(memberChat!).map((message) => message.content)).toEqual(["together"]);
});

test("deleting a channel removes it and stops its member chats' sessions", async () => {
  const [cook, reader] = await bots("cook", "reader");
  const channelId = await createChannel("kitchen", [cook!, reader!]);
  const sent = await send(SendChannelMessage.name, { channelId, content: "hi" });
  const { chatIds } = sent.result as { chatIds: string[] };
  const { chatId: ownChat } = await service.receiveForBot(cook!, "mine");

  const outcome = await send(DeleteChannel.name, { channelId });
  expect(outcome).toMatchObject({ status: "done", result: { channelId, stopped: 2 } });
  expect(appended.filter((entry) => ChannelDeleted.is(entry))).toHaveLength(1);
  expect(service.channels()).toEqual([]);
  expect(vi.mocked(sessions.stopSession).mock.calls.map(([chatId]) => chatId)).toEqual(chatIds);
  expect(vi.mocked(sessions.stopSession)).not.toHaveBeenCalledWith(ownChat);
});

test("ListChannels and ReadChannel answer from the board, appending nothing", async () => {
  const queries = new Queries({
    queries: buildQueryRegistry(stelisQueries),
    handlers: channelHandlers(() => service, warn),
    getState: createLogGetState(log),
  });
  const [cook] = await bots("cook");
  const channelId = await createChannel("kitchen", [cook!]);
  const sent = await send(SendChannelMessage.name, { channelId, content: "first" });
  const { messageId } = sent.result as { messageId: string };
  await send(SendChannelMessage.name, { channelId, content: "second" });
  const before = appended.length;

  expect(await queries.query(ListChannels.create({}))).toEqual({
    channels: [expect.objectContaining({ channelId, name: "kitchen", bots: [cook], messages: 2 })],
  });
  expect(await queries.query(ReadChannel.create({ channelId, after: messageId }))).toMatchObject({
    channelId,
    name: "kitchen",
    messages: [expect.objectContaining({ from: "user", content: "second" })],
  });
  await expect(queries.query(ReadChannel.create({ channelId: "missing" }))).rejects.toThrow(
    'Unknown channel "missing".',
  );
  expect(appended).toHaveLength(before);
});
