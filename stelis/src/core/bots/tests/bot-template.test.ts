import { afterEach, expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  command,
  query,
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
  CreateBot,
  ListBots,
  ListBotTemplates,
  PreviewBot,
  SendChannelMessage,
  stelisCommands,
  stelisQueries,
  UpdateBot,
  WriteBotProfile,
} from "../../system/commands/stelis-commands.js";
import { BOT_SESSION_RUN_TYPE } from "../../system/definitions/stelis-runs.js";
import type { RunState } from "../../runs/projections/run-fold.js";
import { BotCreated, stelisEvents } from "../../system/events/stelis-events.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import { toolName, type BotDef } from "../definitions/bot.js";
import { BotSessionHost } from "../services/bot-session-host.js";
import { ChannelBoard } from "../services/channel-board.js";
import { channelHandlers } from "../handlers/chat-handlers.js";
import { chatQueryHandlers } from "../handlers/chat-queries.js";
import { ChatService } from "../services/chat-service.js";
import {
  defineBotTemplate,
  instantiateBot,
} from "../definitions/bot-template.js";
import { BotRegistry } from "../services/bot-registry.js";
import { BOT_AVATAR_IDS } from "../definitions/bot-avatars.js";

afterEach(() => vi.restoreAllMocks());

const template = defineBotTemplate({
  name: "claude",
  prompt: "Take notes.",
  configurable: {
    model: z.enum(["fable-5.1", "sonnet-5", "opus-5"]).default("sonnet-5"),
    allowedTools: z.array(z.enum(["Read", "WebSearch"])).default(["Read"]),
    limit: z.string().transform(Number).default(2),
  },
  newSession: (session, config) => {
    expectTypeOf(config.limit).toEqualTypeOf<number>();
    expectTypeOf(config.allowedTools).toEqualTypeOf<("Read" | "WebSearch")[]>();
    return `new ${config.model} ${config.allowedTools.join(",")} ${config.limit} ${session.prompt}`;
  },
});

function commandOf(bot: BotDef): string {
  const { newSession } = bot;
  return typeof newSession === "function"
    ? newSession(
        { prompt: "p", runId: "r", channelId: "c", mcpTools: [] },
        bot.config,
      )
    : newSession;
}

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

const madeIn = (log: EventLog) => ({
  emit: emitTo(log),
  getState: createLogGetState(log),
});

function registry(
  log: EventLog,
  extra: Partial<ConstructorParameters<typeof BotRegistry>[0]> = {},
) {
  return new BotRegistry({
    log,
    templates: [template],
    ...extra,
  });
}

test("binds independently validated settings for each instance", () => {
  const first = instantiateBot(template, "first", "first", {
    model: "opus-5",
    limit: "7",
  });
  const second = instantiateBot(template, "second", "second", {});
  expect(commandOf(first)).toBe("new opus-5 Read 7 p");
  expect(commandOf(second)).toBe("new sonnet-5 Read 2 p");
  expect(first.instructions).toContain("You have no profile yet");
  expect(() =>
    instantiateBot(template, "bad", "bad", {
      model: "invalid",
    } as never),
  ).toThrow(z.ZodError);
  expect(() =>
    instantiateBot(template, "bad", "bad", { extra: true } as never),
  ).toThrow(z.ZodError);
});

test.each([undefined, null, [], { model: "string" }])(
  "rejects a malformed configurable map: %j",
  (configurable) => {
    expect(() =>
      defineBotTemplate({
        name: "bad",
        configurable: configurable as never,
        newSession: "true",
      }),
    ).toThrow(/map of Zod schemas/);
  },
);

test("generates distinct IDs for bots with the same name and restores them from the log", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const [first, second] = await Promise.all([
    bots.create(
      {
        name: "writer",
        template: "claude",
        config: { model: "opus-5", limit: "9" },
      },
      madeIn(log),
    ),
    bots.create(
      { name: "writer", template: "claude", config: {} },
      madeIn(log),
    ),
  ]);
  expect(first.id).not.toBe(second.id);
  bots.stop();
  const restarted = registry(log);
  await restarted.start();
  try {
    expect(commandOf(restarted.get(first.id)!)).toBe("new opus-5 Read 9 p");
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
    madeIn(log),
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
    madeIn(log),
  );
  try {
    expect(BOT_AVATAR_IDS).toContain(created.avatar);
    const updated = await bots.update(
      created.id,
      {
        ...created,
        avatar: "amazed-pebble",
        config: { model: "opus-5", limit: "8" },
        prompt: "Write notes",
      },
      emitTo(log),
    );
    await bots.update(
      created.id,
      { ...updated, avatar: "excited-flower" },
      emitTo(log),
    );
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
      code: "unknown_bot",
    });
    const events = [];
    for await (const event of log.read()) {
      events.push(event);
    }
    expect(events.map((event) => event.type)).toEqual([
      "stelis.BotCreated",
      "stelis.BotUpdated",
      "stelis.BotUpdated",
    ]);
  } finally {
    bots.stop();
  }
  const restored = registry(log);
  await restored.start();
  try {
    expect(restored.instance(created.id)).toMatchObject({
      avatar: "excited-flower",
      config: { model: "opus-5", limit: "8" },
    });
    const bot = restored.get(created.id)!;
    expect(bot.instructions).toMatch(/^Write notes\n\nThis is your profile\./);
    expect(commandOf(bot)).toBe("new opus-5 Read 8 p");
    const current = restored.instance(created.id)!;
    const results = await Promise.allSettled([
      restored.update(
        created.id,
        { ...current, avatar: "suspicious-drop" },
        emitTo(log),
      ),
      restored.update(
        created.id,
        { ...current, avatar: "scared-circle" },
        emitTo(log),
      ),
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
  const board = new ChannelBoard({ log });
  await board.start();
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots,
    channels: board,
    runBoard: { get: () => undefined, all: () => [] },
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
    bots,
    sessions: host,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  const handlers = [...channelHandlers, ...chatQueryHandlers(() => chats)];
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
  await chats.start();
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
      PreviewBot.create({
        name: "writer",
        template: "claude",
        config: { model: "opus-5" },
        prompt: "Write notes.",
      }),
    );
    expect(preview).toEqual({ newSession: "new opus-5 Read 2 {{prompt}}" });
    expect(processes.specs).toHaveLength(0);
    expect(bots.all()).toEqual([]);
    const discovery = (await queries.query(ListBotTemplates.create({}))) as {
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
      await send(CreateBot.create({ name: "writer", template: "missing" })),
    ).toMatchObject({
      status: "rejected",
      reason: 'Unknown bot template "missing".',
    });
    for (const config of [
      { model: "invalid" },
      { allowedTools: ["Shell"] },
      { command: "anything" },
    ] as Record<string, string | string[]>[]) {
      expect(
        await send(
          CreateBot.create({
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
      CreateBot.create({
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
        type: "stelis.BotCreated",
        causationId: created.command.id,
        streamId: `bot:${botId}`,
      }),
      expect.objectContaining({ type: "stelis.ChannelOpened" }),
      expect.objectContaining({ type: "stelis.ChannelSystemMessagePosted" }),
    ]);
    expect(await listed()).toMatchObject([{ id: botId, name: "writer" }]);
    const { channelId } = chats.list(botId)[0]!;
    await vi.waitFor(() => expect(processes.specs).toHaveLength(1));
    await vi.waitFor(() =>
      expect(host.status(channelId).running).toBeUndefined(),
    );
    expect(processes.specs[0]!.command).toContain("new opus-5 WebSearch 2");
    expect(processes.specs[0]!.command).toContain(
      "You were just created. Introduce yourself",
    );
    expect(processes.specs[0]!.command).toContain("You have no profile yet");
    await send(
      SendChannelMessage.create({ bot: botId, channelId, content: "hello" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(2));
    await vi.waitFor(() =>
      expect(host.status(channelId).running).toBeUndefined(),
    );
    expect(processes.specs[1]!.command).toContain("new opus-5 WebSearch 2");
    expect(processes.specs[1]!.command).toContain("hello");
    await send(
      SendChannelMessage.create({ bot: botId, channelId, content: "again" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(3));
    expect(processes.specs[2]!.command).toContain("new opus-5 WebSearch 2");
    expect(processes.specs[2]!.command).toContain("again");
    await vi.waitFor(() =>
      expect(host.status(channelId).running).toBeUndefined(),
    );
    const changed = {
      name: "renamed",
      template: "claude",
      version: 1,
      avatar: "loving-monkey",
      config: { model: "sonnet-5" },
      prompt: "Updated prompt",
    } as const;
    expect(
      await send(UpdateBot.create({ id: botId, ...changed })),
    ).toMatchObject({
      status: "done",
      result: { ...changed, version: 2 },
    });
    expect(await listed()).toMatchObject([{ ...changed, version: 2 }]);
    expect(
      await send(UpdateBot.create({ id: botId, ...changed })),
    ).toMatchObject({
      status: "rejected",
      reason: "Bot settings changed. Reopen the editor and try again.",
    });
    await send(
      SendChannelMessage.create({
        bot: botId,
        channelId,
        content: "after edit",
      }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(4));
    expect(processes.specs[3]!.command).toContain("new sonnet-5 Read 2");
    expect(processes.specs[3]!.command).toContain("Updated prompt");
  } finally {
    chats.stop();
    await router.stop();
    await host.stop();
    board.stop();
    bots.stop();
  }
});

test("a bot made without a profile asks for one and writes it from its session", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChannelBoard({ log });
  await board.start();
  const sessions = new Map<string, string>();
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots,
    runBoard: {
      get: (runId) => {
        const bot = sessions.get(runId);
        return bot === undefined
          ? undefined
          : ({
              runType: BOT_SESSION_RUN_TYPE,
              tags: { bot, channelId: "chat" },
            } as unknown as RunState);
      },
      all: () => [],
      onChange: () => () => {},
    },
  });
  const router = new ReactionRouter({
    log,
    handlers: channelHandlers,
    host: { chats },
    executor: {
      run: () => Promise.reject(new Error("no steps here")),
      kill: async () => {},
    },
  });
  await router.start();
  const send = async (pending: PendingCommand, runId?: string) => {
    const [command] = await log.append(pending, { origin: "test", runId });
    return router.awaitCommand(command!, AbortSignal.timeout(5_000));
  };
  try {
    const created = await send(
      CreateBot.create({ name: "helper", template: "claude" }),
    );
    const { id } = created.result as { id: string };
    expect(bots.get(id)!.instructions).toContain("You have no profile yet");
    sessions.set("helper-run", id);

    expect(
      await send(
        WriteBotProfile.create({ profile: "Track my reading list." }),
        "helper-run",
      ),
    ).toMatchObject({ status: "done" });
    expect(bots.instance(id)).toMatchObject({
      name: "helper",
      prompt: "Track my reading list.",
      version: 2,
    });
    expect(bots.get(id)!.instructions).toMatch(
      /^Track my reading list\.\n\nThis is your profile\./,
    );
  } finally {
    chats.stop();
    await router.stop();
    board.stop();
    bots.stop();
  }
});

test("saves a prompt override and replays it", async () => {
  const log = makeLog();
  const bots = registry(log);
  const input = {
    name: "prompts",
    template: "claude",
    config: { limit: "7" },
    prompt: "Write notes for the owner.",
  };
  const created = await bots.create(input, madeIn(log));
  const saved = [];
  for await (const event of log.read()) {
    saved.push(event);
  }
  expect(saved).toHaveLength(1);
  expect(saved[0].payload).toMatchObject(input);
  const restored = registry(log);
  await restored.start();
  try {
    expect(restored.get(created.id)!.instructions).toMatch(
      /^Write notes for the owner\.\n\nThis is your profile\./,
    );
    await expect(
      restored.create(
        { name: "invalid", template: "claude", prompt: 3 },
        madeIn(log),
      ),
    ).rejects.toMatchObject({ code: "invalid_bot_config" });
  } finally {
    restored.stop();
  }
});

test("previews validate settings and do not append events", async () => {
  const log = makeLog();
  const simple = defineBotTemplate({
    name: "simple",
    configurable: {},
    newSession: ({ prompt }) => `echo ${prompt}`,
  });
  const bots = registry(log, { templates: [simple] });
  const definitions = bots.templates();
  expect(definitions[0].prompt).toBeUndefined();
  expect(
    bots.preview({ name: "example", template: "simple", prompt: "" }),
  ).toEqual({ newSession: "echo {{prompt}}" });
  const events = [];
  for await (const event of log.read()) {
    events.push(event);
  }
  expect(events).toHaveLength(0);
  expect(() =>
    bots.preview({ name: "x", template: "simple", config: { unknown: true } }),
  ).toThrow(expect.objectContaining({ code: "invalid_bot_config" }));
});

test("preview passes the symbolic prompt and the settings to the command", () => {
  const log = makeLog();
  const variableTemplate = defineBotTemplate({
    name: "variable",
    configurable: { model: z.enum(["small", "large"]) },
    newSession: (session, config) =>
      `tool --model ${config.model} ${JSON.stringify(session.prompt)}`,
  });
  const bots = registry(log, { templates: [variableTemplate] });
  expect(
    bots.preview({
      name: "test",
      template: "variable",
      config: { model: "large" },
      prompt: "A very long custom prompt",
    }),
  ).toEqual({ newSession: 'tool --model large "{{prompt}}"' });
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
      madeIn(log),
    );
    const editorA = bots.instance(created.id)!;
    const editorB = bots.instance(created.id)!;
    await bots.update(
      created.id,
      { ...editorA, config: { model: "opus-5" } },
      emitTo(log),
    );
    await expect(
      bots.update(
        created.id,
        { ...editorB, avatar: "suspicious-drop" },
        emitTo(log),
      ),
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

test("renames a bot by stable ID and keeps its channel's history", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChannelBoard({ log });
  await board.start();
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots,
    sessions: { received: vi.fn() } as any,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  await chats.start();
  try {
    const created = await bots.create(
      { name: "Original", template: "claude" },
      madeIn(log),
    );
    expect(created).toHaveProperty("id", expect.any(String));
    expect(created.id).not.toBe(created.name);
    const { channelId } = await chats.open(created.id);
    await chats.receive(channelId, "Keep this message");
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
    expect(board.get(channelId)).toMatchObject({
      bots: [{ bot: created.id, notify: "all" }],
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

const Notes = command("notes.Write", z.object({}));
const SaveEntries = command("catalogue.SaveEntries", z.object({}));
const Query = query("catalogue.Query", z.object({}));
const toolTemplate = defineBotTemplate({
  name: "tools",
  configurable: {},
  newSession: "true",
  mcpTools: [Notes, Query],
});

function pluginRegistry(
  log: EventLog,
  extra: Partial<ConstructorParameters<typeof BotRegistry>[0]> = {},
) {
  return registry(log, {
    templates: [toolTemplate],
    pluginTools: new Map([
      ["catalogue", [SaveEntries, Query]],
      ["discord", []],
    ]),
    ...extra,
  });
}

const toolsOf = (bot: BotDef | undefined) => bot?.mcpTools.map(toolName);

test("a bot has the tools of its template and then of each plugin it names, each once", async () => {
  const log = makeLog();
  const bots = pluginRegistry(log);
  await bots.start();
  try {
    const scout = await bots.create(
      { name: "Scout", template: "tools", plugins: ["catalogue"] },
      madeIn(log),
    );
    const critic = await bots.create(
      { name: "Critic", template: "tools" },
      madeIn(log),
    );
    expect(toolsOf(bots.get(scout.id))).toEqual([
      "notes.Write",
      "catalogue.Query",
      "catalogue.SaveEntries",
    ]);
    expect(bots.instance(scout.id)?.plugins).toEqual(["catalogue"]);
    expect(toolsOf(bots.get(critic.id))).toEqual([
      "notes.Write",
      "catalogue.Query",
    ]);
    expect(bots.instance(critic.id)?.plugins).toEqual([]);
  } finally {
    bots.stop();
  }
});

test("refuses a plugin that is not configured or is named twice", async () => {
  const log = makeLog();
  const bots = pluginRegistry(log);
  await expect(
    bots.create(
      { name: "Scout", template: "tools", plugins: ["catalog"] },
      madeIn(log),
    ),
  ).rejects.toMatchObject({
    code: "unknown_bot_plugin",
    message: 'Unknown plugin "catalog". The plugins are: catalogue, discord.',
  });
  await expect(
    bots.create(
      {
        name: "Scout",
        template: "tools",
        plugins: ["catalogue", "catalogue"],
      },
      madeIn(log),
    ),
  ).rejects.toMatchObject({ code: "invalid_bot_config" });
  expect(() =>
    bots.preview({ name: "Scout", template: "tools", plugins: ["catalog"] }),
  ).toThrow(expect.objectContaining({ code: "unknown_bot_plugin" }));
  const events = [];
  for await (const event of log.read()) {
    events.push(event);
  }
  expect(events).toEqual([]);
});

test("an update that drops a plugin drops its tools, and a replay gives the same bot", async () => {
  const log = makeLog();
  const bots = pluginRegistry(log);
  await bots.start();
  let id: string;
  try {
    const created = await bots.create(
      { name: "Scout", template: "tools", plugins: ["catalogue"] },
      madeIn(log),
    );
    id = created.id;
    await bots.update(id, { ...created, plugins: [] }, emitTo(log));
    expect(toolsOf(bots.get(id))).toEqual(["notes.Write", "catalogue.Query"]);
    expect(bots.instance(id)?.plugins).toEqual([]);
  } finally {
    bots.stop();
  }
  const restored = pluginRegistry(log);
  await restored.start();
  try {
    expect(toolsOf(restored.get(id))).toEqual([
      "notes.Write",
      "catalogue.Query",
    ]);
    expect(restored.instance(id)).toEqual(bots.instance(id));
  } finally {
    restored.stop();
  }
});

test("a stored bot without plugins has the tools of its template", async () => {
  const log = makeLog();
  await log.append(
    BotCreated.create({
      id: "old",
      name: "Old",
      template: "tools",
      config: {},
    }),
    { origin: "test" },
  );
  const bots = pluginRegistry(log);
  await bots.start();
  try {
    expect(toolsOf(bots.get("old"))).toEqual([
      "notes.Write",
      "catalogue.Query",
    ]);
    expect(bots.instance("old")?.plugins).toEqual([]);
  } finally {
    bots.stop();
  }
});

test("a stored bot that names a plugin the config lacks runs without its tools and warns once", async () => {
  const log = makeLog();
  const saving = pluginRegistry(log);
  await saving.start();
  const created = await saving.create(
    { name: "Scout", template: "tools", plugins: ["catalogue"] },
    madeIn(log),
  );
  await saving.update(
    created.id,
    { ...created, prompt: "Research." },
    emitTo(log),
  );
  saving.stop();
  const warn = vi.fn();
  const bots = pluginRegistry(log, { pluginTools: new Map(), warn });
  await bots.start();
  try {
    expect(toolsOf(bots.get(created.id))).toEqual([
      "notes.Write",
      "catalogue.Query",
    ]);
    expect(warn.mock.calls).toEqual([
      ['Bot "Scout" names plugin "catalogue", which is not configured.'],
    ]);
  } finally {
    bots.stop();
  }
});

test("UpdateBot on a seeded bot succeeds with the version the seed gave it", async () => {
  const log = makeLog();
  await log.append(
    BotCreated.create({
      id: "assistant",
      name: "Assistant",
      template: "claude",
      config: { model: "opus-5" },
      avatar: "attentive-hexagon",
    }),
    { origin: "seedData" },
  );
  const bots = registry(log);
  await bots.start();
  try {
    const seeded = bots.instance("assistant")!;
    expect(seeded).toMatchObject({ name: "Assistant", version: 1 });

    const updated = await bots.update(
      "assistant",
      { ...seeded, prompt: "Find jobs." },
      emitTo(log),
    );

    expect(updated).toMatchObject({ id: "assistant", version: 2 });
    const streams = [];
    for await (const event of log.read()) {
      streams.push([event.type, event.streamId]);
    }
    expect(streams).toEqual([
      ["stelis.BotCreated", "bot:assistant"],
      ["stelis.BotUpdated", "bot:assistant"],
    ]);
  } finally {
    bots.stop();
  }
});

test("a session of a bot made from a template with instructions starts with those instructions, then the bot's profile", async () => {
  const instructed = defineBotTemplate({
    name: "instructed",
    configurable: {},
    instructions: "You help one person with a job search.",
    newSession: ({ prompt }) => prompt,
  });
  const profiled = instantiateBot(
    instructed,
    "a",
    "A",
    {},
    {
      prompt: "Look for Rust jobs.",
    },
  );
  const unprofiled = instantiateBot(instructed, "b", "B", {});

  expect(profiled.instructions).toMatch(
    /^You help one person with a job search\.\n\nLook for Rust jobs\.\n\nThis is your profile\./,
  );
  expect(unprofiled.instructions).toMatch(
    /^You help one person with a job search\.\n\nYou have no profile yet/,
  );

  const log = makeLog();
  const bots = registry(log, { templates: [instructed] });
  await bots.start();
  const board = new ChannelBoard({ log });
  await board.start();
  const processes = new FakeProcessHost();
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots,
    channels: board,
    runBoard: { get: () => undefined, all: () => [] },
    sessionLog: {
      started: async () => {},
      succeeded: async () => {},
      failed: async () => {},
    },
  });
  const chats = new ChatService({
    attachments: new MemoryAttachmentStore(),
    log,
    board,
    bots,
    sessions: host,
    runBoard: { get: () => undefined, all: () => [], onChange: () => () => {} },
  });
  await host.start("http://stelis.test");
  await chats.start();
  try {
    const created = await chats.createBot(
      { name: "Scout", template: "instructed", prompt: "Look for Rust jobs." },
      madeIn(log),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(1));
    const prompt = processes.specs[0]!.command;
    const instructions = prompt.indexOf(
      "You help one person with a job search.",
    );
    expect(instructions).toBeGreaterThanOrEqual(0);
    expect(prompt.indexOf("Look for Rust jobs.")).toBeGreaterThan(instructions);
    expect(created.prompt).toBe("Look for Rust jobs.");
  } finally {
    chats.stop();
    await host.stop();
    board.stop();
    bots.stop();
  }
});
