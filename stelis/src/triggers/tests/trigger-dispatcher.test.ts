// The dispatcher against a real log, with the saved list stubbed and a
// subscriber standing in for the handler and bot a chain passes through.

import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { z } from "zod";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { secret } from "../../event-store/secret.js";
import {
  ChatMessageReceived,
  ChatMessageSent,
  SendChatMessage,
  stelisCommands,
  stelisEvents,
  type SavedTrigger,
} from "../../stelisEvents.js";
import {
  checkDispatchPayload,
  matchesTrigger,
  renderTriggerPayload,
  renderTriggerText,
  TRIGGER_HOP_LIMIT,
  TriggerDispatcher,
  triggerOrigin,
} from "../trigger-dispatcher.js";

const RecipeAdded = event(
  "RecipeAdded",
  z.object({ title: z.string(), tags: z.array(z.string()), note: z.string().optional() }),
);
const FilesReceived = event(
  "FilesReceived",
  z.object({ content: z.string(), attachments: z.unknown().optional() }),
);
const Counted = event("Counted", z.object({ count: z.number(), tags: z.array(z.string()) }));
const AddRecipe = command(
  "AddRecipe",
  z.object({ title: z.string(), tags: z.unknown().optional() }),
);

const Unlock = command("Unlock", z.object({ key: secret("vault.key") }));

let log: EventLog;
let triggers: SavedTrigger[];
let dispatcher: TriggerDispatcher;
let warn: ReturnType<typeof vi.fn>;
let appended: Envelope[];
const commands = () => appended.filter((entry) => entry.kind === "command");
const bots = { get: (id: string) => (id === "gone" ? undefined : { id }) };

async function until(predicate: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await tick();
  }
  throw new Error("Timed out waiting for the dispatcher.");
}

beforeEach(() => {
  warn = vi.fn();
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ ...stelisEvents, RecipeAdded, FilesReceived, Counted }),
    commands: buildCommandRegistry({ ...stelisCommands, AddRecipe, Unlock }),
  });
  appended = [];
  log.subscribe((entry) => appended.push(entry));
  triggers = [];
  dispatcher = new TriggerDispatcher({ log, triggers: { list: () => triggers }, bots, warn });
  dispatcher.start();
});

afterEach(() => dispatcher.stop());

const said = (bot: string, content: string) =>
  ChatMessageSent.create({ chatId: `chat-${bot}`, bot, messageId: content, content });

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
    renderTriggerText(
      "{{type}} from {{origin}} at {{timestamp}}: {{payload.title}} {{ payload.tags }} {{payload.note}}|{{payload.missing}} {{nope}}",
      envelope,
    ),
  ).toBe(
    'RecipeAdded from api at 2026-09-20T10:00:00.000Z: Soup [\n  "warm"\n] |{{payload.missing}} {{nope}}',
  );
  expect(renderTriggerText("{{payload}}", envelope)).toBe(
    JSON.stringify(envelope.payload, null, 2),
  );
  expect(
    renderTriggerPayload(
      {
        whole: "{{payload.tags}}",
        text: "Tags: {{payload.tags}}",
        missing: "{{payload.missing}}",
        embeddedMissing: "x {{payload.missing}}",
        at: "{{timestamp}}",
        nested: { list: ["{{payload.title}}", "{{payload.missing}}", 3] },
      },
      envelope,
    ),
  ).toEqual({
    whole: ["warm"],
    text: 'Tags: [\n  "warm"\n]',
    embeddedMissing: "x {{payload.missing}}",
    at: "2026-09-20T10:00:00.000Z",
    nested: { list: ["Soup", 3] },
  });
  // Into a field the command declares as a string, a whole placeholder is text.
  expect(
    renderTriggerPayload(
      { title: "{{payload.tags}}", tags: "{{payload.tags}}", other: "{{payload.missing}}" },
      envelope,
      AddRecipe.schema,
    ),
  ).toEqual({ title: '[\n  "warm"\n]', tags: ["warm"] });
});

test("`where` compares payload paths for equality, with a list matching any entry", () => {
  const envelope = (payload: unknown) =>
    ({ kind: "event", type: "RecipeAdded", payload }) as Envelope;
  const trigger = (where: SavedTrigger["on"]["where"]): SavedTrigger => ({
    id: "t",
    on: { kind: "event", type: "RecipeAdded", where },
    dispatch: { type: "AddRecipe", payload: {} },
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

test("`where.bot` selects one bot's chat events, and the dispatch carries the trigger's lineage", async () => {
  triggers = [
    {
      id: "relay",
      on: { kind: "event", type: ChatMessageSent.name, where: { bot: "speaker" } },
      dispatch: {
        type: SendChatMessage.name,
        payload: {
          bot: "watcher",
          content: "{{payload.bot}} said {{payload.content}}",
        },
      },
    },
  ];
  await log.append(said("other", "ignored"), { origin: "bot:other" });
  const [fired] = await log.append(said("speaker", "hello"), {
    origin: "bot:speaker",
    correlationId: "chat-speaker",
  });
  await until(() => commands().length === 1);
  await tick();
  expect(commands()[0]).toMatchObject({
    type: SendChatMessage.name,
    payload: { bot: "watcher", content: "speaker said hello" },
    origin: triggerOrigin("relay"),
    causationId: fired!.id,
    correlationId: "chat-speaker",
  });
  expect(warn).not.toHaveBeenCalled();
});

test("entries a trigger dispatched never fire triggers; history never does either", async () => {
  await log.append(RecipeAdded.create({ title: "Old", tags: [] }), { origin: "api" });
  triggers = [
    {
      id: "echo",
      on: { kind: "command", type: "AddRecipe" },
      dispatch: { type: "AddRecipe", payload: { title: "Again: {{payload.title}}" } },
    },
    {
      id: "warm",
      on: { kind: "event", type: "RecipeAdded", where: { title: ["Soup", "Stew"] } },
      dispatch: { type: "AddRecipe", payload: { title: "Warm: {{payload.title}}" } },
    },
  ];
  dispatcher.stop();
  dispatcher = new TriggerDispatcher({ log, triggers: { list: () => triggers }, bots, warn });
  dispatcher.start();
  await log.append(RecipeAdded.create({ title: "Salad", tags: [] }), { origin: "api" });
  await log.append(RecipeAdded.create({ title: "Stew", tags: [] }), { origin: "api" });
  await until(() => commands().length === 1);
  await tick();
  await tick();
  // "warm" dispatched one command; "echo" would react to it, but it has a trigger: origin.
  expect(commands().map((entry) => [entry.payload, entry.origin])).toEqual([
    [{ title: "Warm: Stew" }, triggerOrigin("warm")],
  ]);
  await log.append(AddRecipe.create({ title: "Bread" }), { origin: "api" });
  await until(() => commands().length === 3);
  expect(commands()[2]!.payload).toEqual({ title: "Again: Bread" });
});

test("a whole-value placeholder passes the raw value through, or omits the field", async () => {
  triggers = [
    {
      id: "files",
      on: { kind: "event", type: FilesReceived.name },
      dispatch: {
        type: "AddRecipe",
        payload: { title: "{{payload.content}}", tags: "{{payload.attachments}}" },
      },
    },
  ];
  const attachments = [{ attachmentId: "a", filename: "f", mediaType: "text/plain", size: 1 }];
  await log.append(FilesReceived.create({ content: "with", attachments }), { origin: "test" });
  await log.append(FilesReceived.create({ content: "without" }), { origin: "test" });
  await until(() => commands().length === 2);
  expect(commands().map((entry) => entry.payload)).toEqual([
    { title: "with", tags: attachments },
    { title: "without" },
  ]);
});

test("a whole-value placeholder into a string field renders as text, so a number reads as its digits", async () => {
  triggers = [
    {
      id: "count",
      on: { kind: "event", type: Counted.name },
      dispatch: {
        type: "AddRecipe",
        payload: { title: "{{payload.count}}", tags: "{{payload.tags}}" },
      },
    },
  ];
  await log.append(Counted.create({ count: 7, tags: ["a"] }), { origin: "test" });
  await until(() => commands().length === 1);
  expect(commands()[0]!.payload).toEqual({ title: "7", tags: ["a"] });
  expect(warn).not.toHaveBeenCalled();
});

test("a dispatch the command's schema refuses is warned about with the trigger's id", async () => {
  triggers = [
    {
      id: "broken",
      on: { kind: "event", type: "RecipeAdded" },
      dispatch: { type: "AddRecipe", payload: { title: 5 } },
    },
    {
      id: "fine",
      on: { kind: "event", type: "RecipeAdded" },
      dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}" } },
    },
  ];
  await log.append(RecipeAdded.create({ title: "Soup", tags: [] }), { origin: "api" });
  await until(() => commands().length === 1);
  expect(commands()[0]!.origin).toBe(triggerOrigin("fine"));
  expect(warn).toHaveBeenCalledTimes(1);
  expect(warn.mock.calls[0]![0]).toMatch(/^Trigger "broken" could not dispatch "AddRecipe"/);
});

test("a dispatch naming a stored secret is refused and warned about", async () => {
  log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ ...stelisEvents, RecipeAdded }),
    commands: buildCommandRegistry({ ...stelisCommands, Unlock }),
    secrets: { "vault.key": { get: async () => "the-key" } },
  });
  log.subscribe((entry) => appended.push(entry));
  dispatcher.stop();
  dispatcher = new TriggerDispatcher({ log, triggers: { list: () => triggers }, bots, warn });
  dispatcher.start();
  triggers = [
    {
      id: "leak",
      on: { kind: "event", type: "RecipeAdded" },
      dispatch: { type: "Unlock", payload: { key: { secretRef: "vault.key" } } },
    },
  ];

  await log.append(RecipeAdded.create({ title: "Soup", tags: [] }), { origin: "api" });
  await until(() => warn.mock.calls.length === 1);

  expect(warn.mock.calls[0]![0]).toMatch(
    /^Trigger "leak" could not dispatch "Unlock".*names a stored secret/,
  );
  expect(commands()).toEqual([]);
});

test("a trigger messaging an unavailable bot is skipped with a warning naming it", async () => {
  triggers = [
    {
      id: "to-gone",
      on: { kind: "event", type: "RecipeAdded" },
      dispatch: {
        type: SendChatMessage.name,
        payload: { bot: "gone", content: "x" },
      },
    },
  ];
  await log.append(RecipeAdded.create({ title: "Soup", tags: [] }), { origin: "api" });
  await until(() => warn.mock.calls.length === 1);
  await tick();
  expect(warn.mock.calls[0]![0]).toBe('Trigger "to-gone" was skipped: bot "gone" is unavailable.');
  expect(commands()).toEqual([]);
});

// A handler turning the command into a received message, and a bot answering
// every message it receives: the chain a self-messaging trigger runs along.
function answeringBot(bot: string): () => void {
  return log.subscribe((entry) => {
    if (SendChatMessage.is(entry) && entry.kind === "command" && entry.payload.bot === bot) {
      void log.append(
        ChatMessageReceived.create({
          chatId: `chat-${bot}`,
          bot,
          messageId: `in-${entry.id}`,
          content: entry.payload.content,
        }),
        {
          origin: `handler:${SendChatMessage.name}`,
          causationId: entry.id,
          correlationId: entry.correlationId,
        },
      );
    } else if (ChatMessageReceived.is(entry) && entry.payload.bot === bot) {
      void log.append(said(bot, `re: ${entry.payload.content}`), {
        origin: `bot:${bot}`,
        causationId: entry.id,
        correlationId: entry.correlationId,
      });
    }
  });
}

const selfMessaging: SavedTrigger = {
  id: "loop",
  on: { kind: "event", type: ChatMessageSent.name, where: { bot: "echo" } },
  dispatch: {
    type: SendChatMessage.name,
    payload: { bot: "echo", content: "{{payload.content}}" },
  },
};

test("a self-messaging chain through a handler stops at the hop limit, warning once per skipped entry", async () => {
  const stop = answeringBot("echo");
  try {
    triggers = [selfMessaging];
    await log.append(said("echo", "start"), { origin: "bot:echo", correlationId: "chat-echo" });
    await until(() => warn.mock.calls.length === 1);
    await tick();
    await tick();
    expect(commands()).toHaveLength(TRIGGER_HOP_LIMIT);
    expect(appended.filter((entry) => ChatMessageSent.is(entry))).toHaveLength(
      TRIGGER_HOP_LIMIT + 1,
    );
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0]![0]).toBe(
      `Trigger "loop" did not fire on event "${ChatMessageSent.name}": its causation chain holds ${TRIGGER_HOP_LIMIT} trigger dispatches, the limit.`,
    );
    // A fresh root starts a new chain.
    await log.append(said("echo", "again"), { origin: "bot:echo" });
    await until(() => warn.mock.calls.length === 2);
    expect(commands()).toHaveLength(TRIGGER_HOP_LIMIT * 2);
  } finally {
    stop();
  }
});

test("an entry with no causation or an unknown one starts at zero, and independent entries never trip the limit", async () => {
  triggers = [
    {
      id: "every",
      on: { kind: "event", type: "RecipeAdded" },
      dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}" } },
    },
  ];
  for (let i = 0; i < TRIGGER_HOP_LIMIT + 5; i++) {
    await log.append(RecipeAdded.create({ title: `r${i}`, tags: [] }), {
      origin: "api",
      causationId: i % 2 === 0 ? undefined : `unknown-${i}`,
    });
  }
  await until(() => commands().length === TRIGGER_HOP_LIMIT + 5);
  expect(warn).not.toHaveBeenCalled();
});

test("the hop table is bounded: a cause that aged out counts as a fresh start", async () => {
  dispatcher.stop();
  dispatcher = new TriggerDispatcher({
    log,
    triggers: { list: () => triggers },
    bots,
    warn,
    hopsKept: 2,
  });
  dispatcher.start();
  triggers = [selfMessaging];
  // Each reply names the last dispatched command as its cause, as a bot's
  // would, but three unrelated entries land in between and age that cause out.
  let cause: string | undefined;
  for (let round = 0; round < TRIGGER_HOP_LIMIT + 2; round++) {
    await log.append(said("echo", `round ${round}`), { origin: "bot:echo", causationId: cause });
    await until(() => commands().length === round + 1);
    cause = commands()[round]!.id;
    for (let filler = 0; filler < 3; filler++) {
      await log.append(RecipeAdded.create({ title: "filler", tags: [] }), { origin: "api" });
    }
  }
  expect(commands()).toHaveLength(TRIGGER_HOP_LIMIT + 2);
  expect(warn).not.toHaveBeenCalled();
});

test("validates literal and templated incoming command fields", () => {
  expect(
    checkDispatchPayload({ bot: "helper", content: "hello" }, SendChatMessage.schema),
  ).toBeUndefined();
  expect(
    checkDispatchPayload(
      {
        bot: "{{payload.bot}}",
        content: "{{payload.content}}",
        attachments: "{{payload.attachments}}",
      },
      SendChatMessage.schema,
    ),
  ).toBeUndefined();
  expect(checkDispatchPayload({ bot: "helper" }, SendChatMessage.schema)).toContain(
    'required field "content"',
  );
  expect(
    checkDispatchPayload({ bot: "{{payload.bot}}", content: 7 }, SendChatMessage.schema),
  ).toContain('sets "content"');
});
