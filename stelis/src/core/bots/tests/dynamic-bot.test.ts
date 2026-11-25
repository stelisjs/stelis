import { afterEach, expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  type PendingCommand,
} from "../../eventsourcing/definitions/command.js";
import { buildEventRegistry } from "../../eventsourcing/definitions/event.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { createLogGetState } from "../../eventsourcing/services/get-state.js";
import { ConcurrencyError } from "../../eventsourcing/errors/event-errors.js";
import type { AppendToStream } from "../../eventsourcing/ports/event-log-store.js";
import { Queries } from "../../eventsourcing/services/queries.js";
import type { Emit } from "../../runs/definitions/reaction.js";
import { ReactionRouter } from "../../runs/services/reaction-router.js";
import {
  CreateDynamicBot,
  ListBots,
  ListDynamicBotTemplates,
  OpenChat,
  PreviewDynamicBot,
  SendChatMessage,
  stelisCommands,
  stelisQueries,
  UpdateDynamicBot,
} from "../../system/commands/stelis-commands.js";
import { stelisEvents } from "../../system/events/stelis-events.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import {
  defineBot,
  renderBotPrompt,
  resolveBotState,
  type BotSessionContext,
} from "../definitions/bot.js";
import { BotSessionHost } from "../services/bot-session-host.js";
import { ChatBoard } from "../services/chat-board.js";
import { chatHandlers } from "../handlers/chat-handlers.js";
import { chatQueryHandlers } from "../handlers/chat-queries.js";
import { ChatService } from "../services/chat-service.js";
import {
  defineDynamicBotTemplate,
  instantiateDynamicBot,
} from "../definitions/dynamic-bot.js";
import { DynamicBotRegistry } from "../services/dynamic-bot-registry.js";
import { BOT_AVATAR_IDS } from "../definitions/bot-avatars.js";

afterEach(() => vi.restoreAllMocks());

const template = defineDynamicBotTemplate({
  name: "claude",
  configurable: {
    model: z.enum(["fable-5.1", "sonnet-5", "opus-5"]).default("sonnet-5"),
    allowedTools: z.array(z.enum(["Read", "WebSearch"])).default(["Read"]),
    limit: z.string().transform(Number).default(2),
  },
  state: (session, config) => {
    expectTypeOf(config.model).toEqualTypeOf<
      "fable-5.1" | "sonnet-5" | "opus-5"
    >();
    expectTypeOf(config.limit).toEqualTypeOf<number>();
    return {
      pendingMessages: session.getPendingMessages(),
      recentMessages: session.getMessages({ withinMs: 5 * 60_000 }),
      limit: Promise.resolve(config.limit),
    };
  },
  newSessionPrompt: (state, config) => {
    expectTypeOf(state.limit).toEqualTypeOf<number>();
    return `${config.model} ${state.recentMessages}`;
  },
  newSession: (session, state, config) => {
    expectTypeOf(state.limit).toEqualTypeOf<number>();
    expectTypeOf(config.allowedTools).toEqualTypeOf<("Read" | "WebSearch")[]>();
    return `new ${config.model} ${config.allowedTools.join(",")} ${state.limit} ${session.prompt}`;
  },
});

class VersionedStore extends MemoryStore {
  override append(batch: AppendToStream) {
    const version = this.committed.filter(
      (row) => row.streamId === batch.streamId,
    ).length;
    if (
      typeof batch.expectedVersion === "number" &&
      batch.expectedVersion !== version
    ) {
      return Promise.reject(
        new ConcurrencyError(batch.streamId!, batch.expectedVersion, version),
      );
    }
    return super.append(batch);
  }
}

const makeLog = () =>
  new EventLog({
    store: new VersionedStore(),
    registry: buildEventRegistry(stelisEvents),
    commands: buildCommandRegistry(stelisCommands),
  });

const emitTo =
  (log: EventLog): Emit =>
  async (pending, options) => {
    const [envelope] = await log.append(pending, {
      origin: "test",
      ...options,
    });
    return envelope!;
  };

function registry(
  log: EventLog,
  extra: Partial<ConstructorParameters<typeof DynamicBotRegistry>[0]> = {},
) {
  return new DynamicBotRegistry({
    log,
    templates: [template],
    bots: [],
    ...extra,
  });
}

test("binds independently validated settings and resolves state for each instance", async () => {
  const context = {
    getPendingMessages: () => [],
    getMessages: () => [],
  } as unknown as BotSessionContext;
  const first = instantiateDynamicBot(template, "first", "first", {
    model: "opus-5",
    limit: "7",
  });
  const second = instantiateDynamicBot(template, "second", "second", {});
  const firstState = await resolveBotState(first, context);
  const secondState = await resolveBotState(second, context);
  expect(firstState.limit).toBe(7);
  expect(secondState.limit).toBe(2);
  expect(renderBotPrompt(first, "chat", "run", firstState)).toContain("opus-5");
  expect(renderBotPrompt(second, "chat", "run", secondState)).toContain(
    "sonnet-5",
  );
  expect(() =>
    instantiateDynamicBot(template, "bad", "bad", {
      model: "invalid",
    } as never),
  ).toThrow(z.ZodError);
  expect(() =>
    instantiateDynamicBot(template, "bad", "bad", { extra: true } as never),
  ).toThrow(z.ZodError);
});

test.each([undefined, null, [], { model: "string" }])(
  "rejects a malformed configurable map: %j",
  (configurable) => {
    expect(() =>
      defineDynamicBotTemplate({
        name: "bad",
        configurable: configurable as never,
        newSession: "true",
      }),
    ).toThrow(/map of Zod schemas/);
  },
);

test("generates distinct IDs for bots with the same name and restores them from the log", async () => {
  const log = makeLog();
  const bots = registry(log, {
    bots: [defineBot({ id: "writer", name: "writer", newSession: "true" })],
  });
  await bots.start();
  const [first, second] = await Promise.all([
    bots.create(
      {
        name: "writer",
        template: "claude",
        config: { model: "opus-5", limit: "9" },
      },
      emitTo(log),
    ),
    bots.create(
      { name: "writer", template: "claude", config: {} },
      emitTo(log),
    ),
  ]);
  expect(first.id).not.toBe(second.id);
  expect(bots.get("writer")?.newSession).toBe("true");
  bots.stop();
  const restarted = registry(log);
  await restarted.start();
  try {
    const bot = restarted.get(first.id)!;
    const state = await resolveBotState(bot, {
      getPendingMessages: () => [],
      getMessages: () => [],
    } as unknown as BotSessionContext);
    expect(state.limit).toBe(9);
    expect(renderBotPrompt(bot, "chat", "run", state)).toContain("opus-5");
    expect(restarted.instance(second.id)).toMatchObject({
      id: second.id,
      name: "writer",
      config: {},
    });
  } finally {
    restarted.stop();
  }
});

test("warns and keeps the instance when a saved template is unavailable", async () => {
  const log = makeLog();
  const saved = await registry(log).create(
    { name: "saved", template: "claude" },
    emitTo(log),
  );
  const warn = vi.fn();
  const bots = registry(log, { templates: [], warn });
  await bots.start();
  try {
    expect(bots.get(saved.id)).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Template "claude" is not configured'),
    );
  } finally {
    bots.stop();
  }
});

test("updates persisted settings and avatars, validates edits, and replays the latest version", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const created = await bots.create(
    { name: "editor", template: "claude" },
    emitTo(log),
  );
  try {
    expect(BOT_AVATAR_IDS).toContain(created.avatar);
    const updated = await bots.update(
      created.id,
      {
        ...created,
        avatar: "orbit",
        config: { model: "opus-5", limit: "8" },
        newSessionPrompt: "Write {{limit}} notes",
      },
      emitTo(log),
    );
    await bots.update(created.id, { ...updated, avatar: "mint" }, emitTo(log));
    for (const invalid of [
      { avatar: "missing" },
      { id: "different" },
      { name: " " },
      { config: { model: "wrong" } },
    ]) {
      await expect(
        bots.update(created.id, { ...updated, ...invalid }, emitTo(log)),
      ).rejects.toMatchObject({
        code: "invalid_bot_config",
      });
    }
    await expect(
      bots.update("absent", updated, emitTo(log)),
    ).rejects.toMatchObject({
      code: "unknown_dynamic_bot",
    });
    const events = [];
    for await (const event of log.read()) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual([
      "stelis.DynamicBotCreated",
      "stelis.DynamicBotUpdated",
      "stelis.DynamicBotUpdated",
    ]);
  } finally {
    bots.stop();
  }
  const restored = registry(log);
  await restored.start();
  try {
    expect(restored.instance(created.id)).toMatchObject({
      avatar: "mint",
      config: { model: "opus-5", limit: "8" },
    });
    const bot = restored.get(created.id)!;
    const state = await resolveBotState(bot, {
      getPendingMessages: () => [],
      getMessages: () => [],
    } as unknown as BotSessionContext);
    expect(renderBotPrompt(bot, "chat", "run", state)).toContain(
      "Write 8 notes",
    );
    const current = restored.instance(created.id)!;
    const results = await Promise.allSettled([
      restored.update(created.id, { ...current, avatar: "cloud" }, emitTo(log)),
      restored.update(created.id, { ...current, avatar: "ember" }, emitTo(log)),
    ]);
    expect(
      results.filter((result) => result.status === "fulfilled"),
    ).toHaveLength(1);
    expect(
      results.find((result) => result.status === "rejected"),
    ).toMatchObject({
      reason: { code: "bot_update_conflict" },
    });
  } finally {
    restored.stop();
  }
});

test("creates bots through commands and starts a new session with their settings for every message", async () => {
  const processes = new FakeProcessHost();
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChatBoard({ log });
  await board.start();
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: [],
    botRegistry: bots,
    chats: board,
    runBoard: { get: () => undefined, all: () => [] },
    getState: createLogGetState(log),
    sessionLog: {
      started: vi.fn(async () => {}),
      succeeded: vi.fn(async () => {}),
      failed: vi.fn(async () => {}),
    },
  });
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: bots,
    sessions: host,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  const handlers = [
    ...chatHandlers,
    ...chatQueryHandlers(
      () => chats,
      () => "http://stelis.test",
    ),
  ];
  const router = new ReactionRouter({
    log,
    handlers,
    host: { chats },
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
  });
  await router.start();
  const queries = new Queries({
    queries: buildQueryRegistry(stelisQueries),
    handlers,
    getState: createLogGetState(log),
  });
  await host.start("http://stelis.test");
  chats.start();
  const send = async (pending: PendingCommand) => {
    const [command] = await log.append(pending, { origin: "test" });
    return router.awaitCommand(command!, AbortSignal.timeout(5_000));
  };
  const listed = async () =>
    (
      (await queries.query(ListBots.create({}))) as {
        bots: Record<string, unknown>[];
      }
    ).bots;
  try {
    const preview = await queries.query(
      PreviewDynamicBot.create({
        name: "writer",
        template: "claude",
        config: { model: "opus-5" },
        newSessionPrompt: "Write {{limit}} notes.",
      }),
    );
    expect(preview).toMatchObject({
      newSession: "new opus-5 Read 2 {{newSessionPrompt}}",
      stateVariables: ["limit", "pendingMessages", "recentMessages"],
      stateValues: {
        limit: { value: "2" },
        pendingMessages: { source: "pendingMessages" },
        recentMessages: { source: "recentMessages", withinMs: 300000 },
      },
    });
    expect(processes.specs).toHaveLength(0);
    expect(bots.all()).toEqual([]);
    const discovery = (await queries.query(
      ListDynamicBotTemplates.create({}),
    )) as {
      templates: {
        configurable: { properties: { model: { enum: string[] } } };
      }[];
    };
    expect(discovery.templates[0]!.configurable.properties.model.enum).toEqual([
      "fable-5.1",
      "sonnet-5",
      "opus-5",
    ]);
    expect(
      await send(
        CreateDynamicBot.create({ name: "writer", template: "missing" }),
      ),
    ).toMatchObject({
      status: "rejected",
      reason: 'Unknown dynamic bot template "missing".',
    });
    for (const config of [
      { model: "invalid" },
      { allowedTools: ["Shell"] },
      { command: "anything" },
    ] as Record<string, string | string[]>[]) {
      expect(
        await send(
          CreateDynamicBot.create({
            name: "writer",
            template: "claude",
            config,
          }),
        ),
      ).toMatchObject({
        status: "rejected",
        reason: 'Invalid configuration for template "claude".',
      });
    }
    expect(bots.all()).toEqual([]);
    const created = await send(
      CreateDynamicBot.create({
        name: "writer",
        template: "claude",
        config: { model: "opus-5", allowedTools: ["WebSearch"] },
      }),
    );
    expect(created.status).toBe("done");
    const botId = (created.result as { id: string }).id;
    expect(botId).toEqual(expect.any(String));
    expect(created.caused).toEqual([
      expect.objectContaining({
        type: "stelis.DynamicBotCreated",
        causationId: created.command.id,
        streamId: `dynamic-bot:${botId}`,
      }),
    ]);
    expect(await listed()).toMatchObject([{ id: botId, name: "writer" }]);
    const opened = await send(OpenChat.create({ bot: botId }));
    expect(opened.status).toBe("done");
    const { chatId } = opened.result as { chatId: string };
    await send(
      SendChatMessage.create({ bot: botId, chatId, content: "hello" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(1));
    await vi.waitFor(() => expect(host.status(chatId).running).toBeUndefined());
    expect(processes.specs[0]!.command).toContain("new opus-5 WebSearch 2");
    expect(processes.specs[0]!.command).toContain("hello");
    await send(
      SendChatMessage.create({ bot: botId, chatId, content: "again" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(2));
    expect(processes.specs[1]!.command).toContain("new opus-5 WebSearch 2");
    expect(processes.specs[1]!.command).toContain("again");
    await vi.waitFor(() => expect(host.status(chatId).running).toBeUndefined());
    const changed = {
      name: "renamed",
      template: "claude",
      version: 1,
      avatar: "fern",
      config: { model: "sonnet-5" },
      newSessionPrompt: "Updated prompt",
    } as const;
    expect(
      await send(UpdateDynamicBot.create({ id: botId, ...changed })),
    ).toMatchObject({
      status: "done",
      result: { ...changed, version: 2 },
    });
    expect(await listed()).toMatchObject([{ ...changed, version: 2 }]);
    expect(
      await send(UpdateDynamicBot.create({ id: botId, ...changed })),
    ).toMatchObject({
      status: "rejected",
      reason: "Bot settings changed. Reopen the editor and try again.",
    });
    await send(
      SendChatMessage.create({ bot: botId, chatId, content: "after edit" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(3));
    expect(processes.specs[2]!.command).toContain("new sonnet-5 Read 2");
    expect(processes.specs[2]!.command).toContain("Updated prompt");
  } finally {
    chats.stop();
    await router.stop();
    await host.stop();
    board.stop();
    bots.stop();
  }
});

test("saves prompt overrides and replays interpolation against each session's fresh state", async () => {
  const log = makeLog();
  const bots = registry(log);
  const input = {
    name: "prompts",
    template: "claude",
    config: { limit: "7" },
    newSessionPrompt: "Write {{limit}} notes for {{pendingMessages}}.",
  };
  const created = await bots.create(input, emitTo(log));
  const saved = [];
  for await (const event of log.read()) {
    saved.push(event);
  }
  expect(saved).toHaveLength(1);
  expect(saved[0].payload).toMatchObject(input);
  const restored = registry(log);
  await restored.start();
  try {
    const bot = restored.get(created.id)!;
    const state = await resolveBotState(bot, {
      getPendingMessages: () => ["fresh"],
      getMessages: () => [],
    } as unknown as BotSessionContext);
    expect(renderBotPrompt(bot, "c", "t", state)).toContain(
      'Write 7 notes for ["fresh"].',
    );
    await expect(
      restored.create(
        { name: "invalid", template: "claude", newSessionPrompt: 3 },
        emitTo(log),
      ),
    ).rejects.toMatchObject({ code: "invalid_bot_config" });
  } finally {
    restored.stop();
  }
});

test("previews validate settings and do not append events", async () => {
  const log = makeLog();
  const simple = defineDynamicBotTemplate({
    name: "simple",
    configurable: {},
    newSession: ({ prompt }) => `echo ${prompt}`,
  });
  const bots = registry(log, { templates: [simple] });
  const definitions = bots.templates();
  expect(definitions[0].newSessionPrompt).toBe(
    "Help the user with their requests.",
  );
  expect(
    await bots.preview(
      { name: "example", template: "simple", newSessionPrompt: "" },
      "http://localhost:1234",
    ),
  ).toMatchObject({
    newSession: "echo {{newSessionPrompt}}",
    stateVariables: [],
  });
  const events = [];
  for await (const event of log.read()) {
    events.push(event);
  }
  expect(events).toHaveLength(0);
  await expect(
    bots.preview(
      { name: "x", template: "simple", config: { unknown: true } },
      "http://localhost:1234",
    ),
  ).rejects.toMatchObject({ code: "invalid_bot_config" });
});

test("preview lists state fields and passes symbolic prompts to builders", async () => {
  const log = makeLog();
  const variableTemplate = defineDynamicBotTemplate({
    name: "variable",
    configurable: { model: z.enum(["small", "large"]) },
    state: () => ({ initial: true }),
    newSession: (session, _state, config) =>
      `tool --model ${config.model} ${JSON.stringify(session.prompt)}`,
  });
  const bots = registry(log, { templates: [variableTemplate] });
  const preview = await bots.preview(
    {
      name: "test",
      template: "variable",
      config: { model: "large" },
      newSessionPrompt: "A very long custom prompt",
    },
    "http://localhost:1234",
  );
  expect(preview).toEqual({
    newSession: 'tool --model large "{{newSessionPrompt}}"',
    stateVariables: ["initial"],
    stateValues: { initial: { value: "true" } },
  });
});

test("rejects a stale editor save without overwriting intervening settings", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  try {
    const created = await bots.create(
      {
        name: "shared",
        template: "claude",
        config: { model: "sonnet-5" },
      },
      emitTo(log),
    );
    const editorA = bots.instance(created.id)!;
    const editorB = bots.instance(created.id)!;
    await bots.update(
      created.id,
      { ...editorA, config: { model: "opus-5" } },
      emitTo(log),
    );
    await expect(
      bots.update(created.id, { ...editorB, avatar: "cloud" }, emitTo(log)),
    ).rejects.toMatchObject({
      code: "bot_update_conflict",
    });
    expect(bots.instance(created.id)!).toMatchObject({
      version: 2,
      config: { model: "opus-5" },
    });
    const { version, ...withoutVersion } = bots.instance(created.id)!;
    await expect(
      bots.update(created.id, withoutVersion, emitTo(log)),
    ).rejects.toMatchObject({
      code: "invalid_bot_config",
    });
    expect(bots.instance(created.id)!.version).toBe(version);
  } finally {
    bots.stop();
  }
});

test("renames a bot by stable ID and replays its existing chat history", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChatBoard({ log });
  await board.start();
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots: [],
    botRegistry: bots,
    sessions: { received: vi.fn() } as any,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  chats.start();
  try {
    const created = await bots.create(
      { name: "Original", template: "claude" },
      emitTo(log),
    );
    expect(created).toHaveProperty("id", expect.any(String));
    expect(created.id).not.toBe(created.name);
    const { chatId } = await chats.open(created.id);
    await chats.receive(chatId, "Keep this message");
    const updated = await bots.update(
      created.id,
      { ...created, name: "Renamed" },
      emitTo(log),
    );
    expect(updated).toMatchObject({
      id: created.id,
      name: "Renamed",
      version: 2,
    });
    expect(board.get(chatId)).toMatchObject({
      bot: created.id,
      messages: [{ content: "Keep this message" }],
    });
    expect(bots.get(created.id)?.name).toBe("Renamed");
    bots.stop();
    const restored = registry(log);
    await restored.start();
    try {
      expect(restored.instance(created.id)).toEqual(updated);
      expect(restored.get(created.id)?.name).toBe("Renamed");
    } finally {
      restored.stop();
    }
  } finally {
    chats.stop();
    bots.stop();
    board.stop();
  }
});
