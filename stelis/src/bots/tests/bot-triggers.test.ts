// Triggers against a real log, board, registry and service, with the session
// host replaced by a recorder: what matters is which chat message lands on the
// log for which envelope.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { AttachmentStore } from "../attachment-store.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  stelisEvents,
  type BotTrigger,
} from "../../stelisEvents.js";
import { botOrigin, type ChatMessage } from "../bot.js";
import { BotTriggers, matchesTrigger, renderTriggerMessage } from "../bot-triggers.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService, type ChatSessions } from "../chat-service.js";
import { defineDynamicBotTemplate } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";

const RecipeAdded = event(
  "RecipeAdded",
  z.object({ title: z.string(), tags: z.array(z.string()) }),
);
const FilesReceived = event(
  "FilesReceived",
  z.object({ content: z.string(), attachments: z.unknown().optional() }),
);
const AddRecipe = command("AddRecipe", z.object({ title: z.string() }));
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
let triggers: BotTriggers;
let warn: ReturnType<typeof vi.fn>;

async function logged(): Promise<Envelope[]> {
  const out: Envelope[] = [];
  for await (const e of log.read({ kinds: ["event", "command"] })) out.push(e);
  return out;
}

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await tick();
  }
  throw new Error("Timed out waiting for the trigger to land.");
}

const received = () => (sessions.received as ReturnType<typeof vi.fn>).mock.calls.map(([m]) => m);
const commands = () => appended.filter((e) => e.kind === "command");
let appended: Envelope[] = [];

beforeEach(async () => {
  vi.mocked(sessions.received).mockReset();
  warn = vi.fn();
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ ...stelisEvents, RecipeAdded, FilesReceived }),
    commands: buildCommandRegistry({ AddRecipe }),
  });
  appended = [];
  log.subscribe((e) => appended.push(e));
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
  service.start();
  triggers = new BotTriggers({ log, bots: registry, chats: service, warn });
  triggers.start();
});

afterEach(() => {
  triggers.stop();
  service.stop();
  board.stop();
  registry.stop();
});

test("renders envelope fields and dotted payload paths, leaving unknown placeholders", () => {
  const envelope = {
    id: "e1",
    kind: "event",
    type: "RecipeAdded",
    origin: "api",
    payload: { title: "Soup", tags: ["warm"], note: null },
    timestamp: new Date("2026-09-20T10:00:00Z"),
  } as unknown as Envelope;
  expect(
    renderTriggerMessage(
      "{{type}} from {{origin}} at {{timestamp}}: {{payload.title}} {{ payload.tags }} {{payload.note}}|{{payload.missing}} {{nope}}",
      envelope,
    ),
  ).toBe(
    'RecipeAdded from api at 2026-09-20T10:00:00.000Z: Soup [\n  "warm"\n] |{{payload.missing}} {{nope}}',
  );
  expect(renderTriggerMessage("{{payload}}", envelope)).toBe(
    JSON.stringify(envelope.payload, null, 2),
  );
});

test("`where` compares payload paths for equality, with a list matching any entry", () => {
  const envelope = (payload: unknown) =>
    ({ kind: "event", type: "RecipeAdded", payload }) as Envelope;
  const trigger = (where: BotTrigger["where"]): BotTrigger => ({
    kind: "event",
    type: "RecipeAdded",
    where,
    message: "m",
  });
  const soup = envelope({ title: "Soup", servings: 4, vegan: false, source: { site: "blog" } });
  expect(matchesTrigger(trigger(undefined), soup)).toBe(true);
  expect(matchesTrigger(trigger({ title: "Soup", vegan: false }), soup)).toBe(true);
  expect(matchesTrigger(trigger({ title: "Bread" }), soup)).toBe(false);
  expect(matchesTrigger(trigger({ servings: "4" }), soup)).toBe(false);
  expect(matchesTrigger(trigger({ "source.site": "blog" }), soup)).toBe(true);
  expect(matchesTrigger(trigger({ "source.site": ["news", "blog"] }), soup)).toBe(true);
  expect(matchesTrigger(trigger({ "source.site": ["news"] }), soup)).toBe(false);
  expect(matchesTrigger(trigger({ missing: "x" }), soup)).toBe(false);
  expect(matchesTrigger(trigger({ "title.length": 4 }), soup)).toBe(false);
  expect(matchesTrigger(trigger({ title: "Soup" }), { ...soup, type: "Other" } as Envelope)).toBe(
    false,
  );
  expect(matchesTrigger(trigger(undefined), { ...soup, kind: "command" } as Envelope)).toBe(false);
});

test("a filtered trigger delivers only for payloads that match its `where`", async () => {
  await registry.create({
    name: "cook",
    template: "plain",
    triggers: [
      {
        kind: "event",
        type: "RecipeAdded",
        where: { title: ["Soup", "Stew"] },
        message: "Warm: {{payload.title}}",
      },
    ],
  });
  await log.append(RecipeAdded.create({ title: "Salad", tags: [] }), { origin: "api" });
  await log.append(RecipeAdded.create({ title: "Stew", tags: [] }), { origin: "api" });
  await until(() => received().length === 1);
  await tick();
  expect(received().map((message) => message.content)).toEqual(["Warm: Stew"]);
});

test("a `from: self` trigger fires for the bot's own entries only, dispatching its command with the payload rendered", async () => {
  const bot = await registry.create({
    name: "cook",
    template: "plain",
    triggers: [
      {
        kind: "event",
        type: "stelis.ChatMessageSent",
        from: "self",
        send: { type: "AddRecipe", payload: { title: "Said: {{payload.content}}" } },
      },
      { kind: "event", type: "RecipeAdded", message: "New: {{payload.title}}" },
    ],
  });
  const other = await registry.create({ name: "other", template: "plain" });
  const { chatId } = await service.receiveForBot(bot.id, "open");
  await until(() => received().length === 1);
  const said = (content: string) => ChatMessageSent.create({ chatId, messageId: content, content });
  await log.append(said("from user"), { origin: "api" });
  await log.append(said("from other"), { origin: botOrigin(other.id) });
  const [own] = await log.append(said("hello"), {
    origin: botOrigin(bot.id),
    correlationId: chatId,
  });
  await log.append(RecipeAdded.create({ title: "Own", tags: [] }), { origin: botOrigin(bot.id) });
  await until(() => commands().length === 1);
  await tick();
  const [command] = commands();
  expect(command).toMatchObject({
    type: "AddRecipe",
    payload: { title: "Said: hello" },
    origin: botOrigin(bot.id),
    causationId: own!.id,
    correlationId: chatId,
  });
  expect(received()).toHaveLength(1);
  expect(warn.mock.calls.filter(([message]) => String(message).includes("trigger"))).toEqual([]);

  await log.append(
    { kind: "command", type: "AddRecipe", payload: { title: "x" } },
    { origin: botOrigin(bot.id) },
  );
  await tick();
  await tick();
  expect(commands()).toHaveLength(2);
});

test("a `send` trigger whose rendered payload the command refuses is warned about", async () => {
  const bot = await registry.create({
    name: "cook",
    template: "plain",
    triggers: [
      {
        kind: "event",
        type: "stelis.ChatMessageSent",
        from: "self",
        send: { type: "AddRecipe", payload: { title: 5 } },
      },
    ],
  });
  const { chatId } = await service.receiveForBot(bot.id, "open");
  await log.append(ChatMessageSent.create({ chatId, messageId: "m", content: "hi" }), {
    origin: botOrigin(bot.id),
  });
  const warned = () => warn.mock.calls.find(([message]) => String(message).includes("trigger"));
  await until(() => warned() !== undefined);
  expect(warned()![0]).toMatch(/trigger on event "stelis.ChatMessageSent" was not delivered/);
  expect(commands()).toEqual([]);
});

test("a matching event opens the bot's chat and delivers the rendered message under the event's causation", async () => {
  const bot = await registry.create({
    name: "cook",
    template: "plain",
    triggers: [
      { kind: "event", type: "RecipeAdded", message: "New recipe: {{payload.title}}" },
      { kind: "command", type: "AddRecipe", message: "Someone asked for {{payload.title}}" },
    ],
  });
  expect(registry.triggers()).toEqual([{ botId: bot.id, triggers: bot.triggers }]);

  const [added] = await log.append(RecipeAdded.create({ title: "Soup", tags: [] }), {
    origin: "api",
  });
  await until(() => received().length === 1);
  const events = await logged();
  const opened = events.find((e) => ChatOpened.is(e))!;
  const message = events.find((e) => ChatMessageReceived.is(e))!;
  expect(opened.payload).toMatchObject({ bot: bot.id });
  expect(opened.causationId).toBe(added!.id);
  expect(message.payload).toMatchObject({ content: "New recipe: Soup" });
  expect(message.causationId).toBe(added!.id);
  expect(received()[0]).toMatchObject({ content: "New recipe: Soup", from: "user" });

  // A command matches by kind, and lands on the same chat rather than a new one.
  await log.append(
    { kind: "command", type: "AddRecipe", payload: { title: "Bread" } },
    { origin: "api" },
  );
  await until(() => received().length === 2);
  expect(received()[1]).toMatchObject({
    chatId: (opened.payload as { chatId: string }).chatId,
    content: "Someone asked for Bread",
  });
  expect((await logged()).filter((e) => ChatOpened.is(e))).toHaveLength(1);
});

test("ignores other types and, by default, what the bot appended itself", async () => {
  const bot = await registry.create({
    name: "cook",
    template: "plain",
    triggers: [{ kind: "event", type: "RecipeAdded", message: "never" }],
  });
  await log.append(RecipeAdded.create({ title: "Own", tags: [] }), { origin: botOrigin(bot.id) });
  await log.append(
    { kind: "command", type: "AddRecipe", payload: { title: "Bread" } },
    { origin: "api" },
  );
  await tick();
  await tick();
  expect(received()).toEqual([]);
  expect((await logged()).filter((e) => ChatOpened.is(e))).toHaveLength(0);
  expect(warn).not.toHaveBeenCalled();
});

test("a delivery failure is warned about and does not stop later triggers", async () => {
  const bot = await registry.create({
    name: "cook",
    template: "plain",
    triggers: [{ kind: "event", type: "RecipeAdded", message: "{{payload.title}}" }],
  });
  service.stop();
  await log.append(RecipeAdded.create({ title: "Soup", tags: [] }), { origin: "api" });
  await until(() => warn.mock.calls.length === 1);
  expect(warn).toHaveBeenCalledWith(
    expect.stringContaining(`Bot "${bot.id}" trigger on event "RecipeAdded" was not delivered`),
  );
  service.start();
  await log.append(RecipeAdded.create({ title: "Stew", tags: [] }), { origin: "api" });
  await until(() => received().length === 1);
  expect((received()[0] as ChatMessage).content).toBe("Stew");
});

test("message triggers forward validated attachments and warn on invalid values", async () => {
  const chats = { receiveForBot: vi.fn().mockResolvedValue({}) };
  triggers.stop();
  triggers = new BotTriggers({
    log,
    warn,
    chats,
    bots: {
      triggers: () => [
        {
          botId: "reader",
          triggers: [{ kind: "event", type: FilesReceived.name, message: "{{payload.content}}" }],
        },
      ],
    },
  });
  triggers.start();
  const attachments = [
    {
      attachmentId: "01991234-1234-7000-8000-000000000001",
      filename: "file",
      mediaType: "text/plain",
      size: 5,
    },
  ];
  const [event] = await log.append(FilesReceived.create({ content: "", attachments }), {
    origin: "test",
  });
  await vi.waitFor(() =>
    expect(chats.receiveForBot).toHaveBeenCalledWith("reader", "", event!.id, attachments),
  );
  await log.append(
    FilesReceived.create({ content: "text", attachments: [{ path: "/untrusted" }] }),
    { origin: "test" },
  );
  await vi.waitFor(() => expect(chats.receiveForBot).toHaveBeenCalledTimes(2));
  expect(chats.receiveForBot.mock.calls[1][1]).toBe("text");
  expect(chats.receiveForBot.mock.calls[1][3]).toBeUndefined();
  expect(warn).toHaveBeenCalledWith(expect.stringContaining("invalid attachments"));
});

test("command triggers ignore attachments", async () => {
  triggers.stop();
  const chats = { receiveForBot: vi.fn() };
  triggers = new BotTriggers({
    log,
    warn,
    chats,
    bots: {
      triggers: () => [
        {
          botId: "reader",
          triggers: [
            {
              kind: "event",
              type: FilesReceived.name,
              send: { type: AddRecipe.name, payload: { title: "{{payload.content}}" } },
            },
          ],
        },
      ],
    },
  });
  triggers.start();
  await log.append(FilesReceived.create({ content: "title", attachments: "invalid" }), {
    origin: "test",
  });
  await vi.waitFor(() => expect(commands()).toHaveLength(1));
  expect(commands()[0].payload).toEqual({ title: "title" });
  expect(chats.receiveForBot).not.toHaveBeenCalled();
  expect(warn).not.toHaveBeenCalled();
});
