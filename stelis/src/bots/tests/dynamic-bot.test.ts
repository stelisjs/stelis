import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { AttachmentStore } from "../attachment-store.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { ConcurrencyError, type AppendToStream } from "../../event-store/event-store.js";
import { createStelisServer } from "../../server/server.js";
import { stelisEvents } from "../../stelisEvents.js";
import type { TaskState } from "../../tasks/task-fold.js";
import type { TaskService } from "../../tasks/task-service.js";
import { PtyTerminal } from "../../runs/pty-terminal.js";
import { defineBot, renderBotPrompt, resolveBotState, type BotSessionContext } from "../bot.js";
import { BotSessionHost } from "../bot-session-host.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService } from "../chat-service.js";
import { defineDynamicBotTemplate, instantiateDynamicBot } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";
import { BOT_AVATAR_IDS } from "../bot-avatars.js";

vi.mock("../../runs/pty-terminal.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../runs/pty-terminal.js")>()),
  loadNodePty: vi.fn(async () => ({})),
}));
afterEach(() => vi.restoreAllMocks());

const template = defineDynamicBotTemplate({
  name: "claude",
  configurable: {
    model: z.enum(["fable-5.1", "sonnet-5", "opus-5"]).default("sonnet-5"),
    allowedTools: z.array(z.enum(["Read", "WebSearch"])).default(["Read"]),
    limit: z.string().transform(Number).default(2),
  },
  state: (session, config) => {
    expectTypeOf(config.model).toEqualTypeOf<"fable-5.1" | "sonnet-5" | "opus-5">();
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
  reopenedSessionPrompt: (state, config) => `${config.model} continue ${state.pendingMessages}`,
  newSession: (session, state, config) => {
    expectTypeOf(state.limit).toEqualTypeOf<number>();
    expectTypeOf(config.allowedTools).toEqualTypeOf<("Read" | "WebSearch")[]>();
    return `new ${config.model} ${config.allowedTools.join(",")} ${state.limit} ${session.prompt}`;
  },
  reopenSession: {
    withinMs: 60_000,
    command: (session, _state, config) =>
      `resume ${config.model} ${session.sessions[0]} ${session.prompt}`,
  },
});

class VersionedStore extends MemoryStore {
  override append(batch: AppendToStream) {
    const version = this.committed.filter((row) => row.streamId === batch.streamId).length;
    if (typeof batch.expectedVersion === "number" && batch.expectedVersion !== version) {
      return Promise.reject(new ConcurrencyError(batch.streamId!, batch.expectedVersion, version));
    }
    return super.append(batch);
  }
}

const makeLog = () =>
  new EventLog({ store: new VersionedStore(), registry: buildEventRegistry(stelisEvents) });

function registry(
  log: EventLog,
  extra: Partial<ConstructorParameters<typeof DynamicBotRegistry>[0]> = {},
) {
  return new DynamicBotRegistry({ log, templates: [template], bots: [], ...extra });
}

test("binds independently validated settings and resolves state for each instance", async () => {
  const context = {
    getPendingMessages: () => [],
    getMessages: () => [],
  } as unknown as BotSessionContext;
  const first = instantiateDynamicBot(template, "first", "first", { model: "opus-5", limit: "7" });
  const second = instantiateDynamicBot(template, "second", "second", {});
  const firstState = await resolveBotState(first, context);
  const secondState = await resolveBotState(second, context);
  expect(firstState.limit).toBe(7);
  expect(secondState.limit).toBe(2);
  expect(renderBotPrompt(first, "chat", "run", firstState)).toContain("opus-5");
  expect(renderBotPrompt(second, "chat", "run", secondState)).toContain("sonnet-5");
  expect(() =>
    instantiateDynamicBot(template, "bad", "bad", { model: "invalid" } as never),
  ).toThrow(z.ZodError);
  expect(() => instantiateDynamicBot(template, "bad", "bad", { extra: true } as never)).toThrow(
    z.ZodError,
  );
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
    bots.create({ name: "writer", template: "claude", config: { model: "opus-5", limit: "9" } }),
    bots.create({ name: "writer", template: "claude", config: {} }),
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

test("saves triggers with the bot, lists them, and refuses a malformed one", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  try {
    const triggers = [
      { kind: "event" as const, type: "stelis.ChatMessageSent", message: "{{payload}}" },
    ];
    const created = await bots.create({ name: "cook", template: "claude", triggers });
    expect(created.triggers).toEqual(triggers);
    expect(bots.triggers()).toEqual([{ botId: created.id, triggers }]);
    const cleared = await bots.update(created.id, { ...created, triggers: undefined });
    expect(cleared.triggers).toBeUndefined();
    expect(bots.triggers()).toEqual([]);
    for (const invalid of [
      [{ kind: "task", type: "RecipeAdded", message: "x" }],
      [{ kind: "event", type: "", message: "x" }],
      [{ kind: "event", type: "RecipeAdded", message: "" }],
      [{ kind: "event", type: "stelis.ChatMessageSent", from: "anyone", message: "x" }],
    ]) {
      await expect(
        bots.update(created.id, { ...cleared, triggers: invalid }),
      ).rejects.toMatchObject({ status: 400, code: "invalid_bot_config" });
    }
    await expect(
      bots.create({
        name: "cook",
        template: "claude",
        triggers: [{ kind: "event", type: "RecipeAdded", message: "x" }],
      }),
    ).rejects.toMatchObject({
      status: 400,
      message: 'A trigger names unknown event "RecipeAdded".',
    });
    await expect(
      bots.create({
        name: "cook",
        template: "claude",
        triggers: [
          {
            kind: "event",
            type: "stelis.ChatMessageSent",
            send: { type: "AddRecipe", payload: {} },
          },
        ],
      }),
    ).rejects.toMatchObject({ message: 'A trigger sends unknown command "AddRecipe".' });
  } finally {
    bots.stop();
  }
});

test("warns and keeps the instance when a saved template is unavailable", async () => {
  const log = makeLog();
  const saved = await registry(log).create({ name: "saved", template: "claude" });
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
  const created = await bots.create({ name: "editor", template: "claude" });
  try {
    expect(BOT_AVATAR_IDS).toContain(created.avatar);
    const updated = await bots.update(created.id, {
      ...created,
      avatar: "orbit",
      config: { model: "opus-5", limit: "8" },
      newSessionPrompt: "Write {{limit}} notes",
      reopenedSessionPrompt: "Continue",
      withinMs: 0,
    });
    await bots.update(created.id, { ...updated, avatar: "mint", withinMs: 1000 });
    for (const invalid of [
      { avatar: "missing" },
      { id: "different" },
      { name: " " },
      { config: { model: "wrong" } },
    ]) {
      await expect(bots.update(created.id, { ...updated, ...invalid })).rejects.toMatchObject({
        status: 400,
      });
    }
    await expect(bots.update("absent", updated)).rejects.toMatchObject({ status: 404 });
    const events = [];
    for await (const event of log.read()) events.push(event);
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
      withinMs: 1000,
      config: { model: "opus-5", limit: "8" },
    });
    const bot = restored.get(created.id)!;
    const state = await resolveBotState(bot, {
      getPendingMessages: () => [],
      getMessages: () => [],
    } as unknown as BotSessionContext);
    expect(renderBotPrompt(bot, "chat", "run", state)).toContain("Write 8 notes");
    expect(bot.reopenSession?.withinMs).toBe(1000);
    const current = restored.instance(created.id)!;
    const results = await Promise.allSettled([
      restored.update(created.id, { ...current, avatar: "cloud" }),
      restored.update(created.id, { ...current, avatar: "ember" }),
    ]);
    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    expect(results.find((result) => result.status === "rejected")).toMatchObject({
      reason: { status: 409 },
    });
  } finally {
    restored.stop();
  }
});

test("creates bots through HTTP and runs new and reopened sessions with their settings", async () => {
  const spawn = vi.spyOn(PtyTerminal.prototype, "spawn").mockResolvedValue(0);
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChatBoard({ log });
  await board.start();
  const host = new BotSessionHost({
    attachments: new AttachmentStore(process.cwd()),
    projectRoot: process.cwd(),
    bots: [],
    botRegistry: bots,
    chats: board,
    taskBoard: { get: () => undefined, all: () => [] },
    sessionLog: {
      dispatched: vi.fn(async () => {}),
      claimed: vi.fn(async () => {}),
      succeeded: vi.fn(async () => {}),
      failed: vi.fn(async () => {}),
    },
  });
  const chats = new ChatService({
    attachments: new AttachmentStore(process.cwd()),
    log,
    board,
    bots: [],
    botRegistry: bots,
    sessions: host,
    taskBoard: { get: () => undefined },
  });
  const server = createStelisServer({
    log,
    events: new Map(),
    chats,
    taskService: {} as TaskService,
  });
  const port = await server.listen(0);
  await host.start(`http://localhost:${port}`);
  chats.start();
  const request = async (path: string, body?: unknown, method = "POST") => {
    const response = await fetch(
      `http://127.0.0.1:${port}${path}`,
      body === undefined
        ? {}
        : {
            method,
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
    return { status: response.status, body: (await response.json()) as any };
  };
  try {
    const preview = await request("/api/bots/preview", {
      name: "writer",
      template: "claude",
      config: { model: "opus-5" },
      newSessionPrompt: "Write {{limit}} notes.",
      reopenedSessionPrompt: "Continue briefly.",
    });
    expect(preview).toMatchObject({
      status: 200,
      body: {
        newSession: "new opus-5 Read 2 {{newSessionPrompt}}",
        stateVariables: ["limit", "pendingMessages", "recentMessages"],
        stateValues: {
          limit: { value: "2" },
          pendingMessages: { source: "pendingMessages" },
          recentMessages: { source: "recentMessages", withinMs: 300000 },
        },
        reopenSession: "resume opus-5 {{resumeSessionId}} {{reopenedSessionPrompt}}",
      },
    });
    expect(spawn).not.toHaveBeenCalled();
    expect(bots.all()).toEqual([]);
    const discovery = await request("/api/dynamic-bot-templates");
    expect(discovery.body.templates[0].configurable.properties.model.enum).toEqual([
      "fable-5.1",
      "sonnet-5",
      "opus-5",
    ]);
    expect(await request("/api/bots", { name: "writer", template: "missing" })).toMatchObject({
      status: 404,
    });
    for (const config of [
      { model: "invalid" },
      { allowedTools: ["Shell"] },
      { command: "anything" },
    ]) {
      expect(
        await request("/api/bots", { name: "writer", template: "claude", config }),
      ).toMatchObject({ status: 400, body: { error: { code: "invalid_bot_config" } } });
    }
    expect(bots.all()).toEqual([]);
    const created = await request("/api/bots", {
      name: "writer",
      template: "claude",
      config: { model: "opus-5", allowedTools: ["WebSearch"] },
    });
    expect(created.status).toBe(201);
    const botId = created.body.id;
    expect(botId).toEqual(expect.any(String));
    expect(await request("/api/bots")).toMatchObject({
      body: { bots: [{ id: botId, name: "writer" }] },
    });
    const opened = await request(`/api/bots/${botId}/chats`, {});
    expect(opened.status).toBe(201);
    const chatId = opened.body.chatId;
    await request(`/api/chats/${chatId}/messages`, { content: "hello" });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(1));
    await vi.waitFor(() => expect(host.status(chatId).running).toBeUndefined());
    expect(spawn.mock.calls[0][1].command).toContain("new opus-5 WebSearch 2");
    expect(spawn.mock.calls[0][1].command).toContain("hello");
    await request(`/api/chats/${chatId}/messages`, { content: "again" });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(2));
    expect(spawn.mock.calls[1][1].command).toContain("resume opus-5");
    expect(spawn.mock.calls[1][1].command).toContain("continue");
    expect(spawn.mock.calls[1][1].command).toContain("again");
    await vi.waitFor(() => expect(host.status(chatId).running).toBeUndefined());
    const changed = {
      name: "renamed",
      template: "claude",
      version: 1,
      avatar: "fern",
      config: { model: "sonnet-5" },
      newSessionPrompt: "Updated prompt",
      withinMs: 0,
    };
    expect(await request(`/api/bots/${botId}`, changed, "PUT")).toMatchObject({
      status: 200,
      body: { ...changed, version: 2 },
    });
    expect(await request("/api/bots")).toMatchObject({
      body: { bots: [{ ...changed, version: 2 }] },
    });
    expect(await request(`/api/bots/${botId}`, changed, "PUT")).toMatchObject({
      status: 409,
      body: { error: { code: "bot_update_conflict" } },
    });
    await request(`/api/chats/${chatId}/messages`, { content: "after edit" });
    await vi.waitFor(() => expect(spawn).toHaveBeenCalledTimes(3));
    expect(spawn.mock.calls[2][1].command).toContain("new sonnet-5 Read 2");
    expect(spawn.mock.calls[2][1].command).toContain("Updated prompt");
  } finally {
    chats.stop();
    await host.stop();
    await server.close();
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
    reopenedSessionPrompt: "Continue {{limit}} notes.",
  };
  const created = await bots.create(input);
  const saved = [];
  for await (const event of log.read()) saved.push(event);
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
    expect(renderBotPrompt(bot, "c", "t", state)).toContain('Write 7 notes for ["fresh"].');
    expect(renderBotPrompt(bot, "c", "t", state, true)).toContain("Continue 7 notes.");
    await expect(
      restored.create({ name: "invalid", template: "claude", newSessionPrompt: 3 }),
    ).rejects.toMatchObject({ status: 400 });
  } finally {
    restored.stop();
  }
});

test("previews validate settings, do not append events, and show absent reopen commands", async () => {
  const log = makeLog();
  const simple = defineDynamicBotTemplate({
    name: "simple",
    configurable: {},
    newSession: ({ prompt }) => `echo ${prompt}`,
  });
  const bots = registry(log, { templates: [simple] });
  const definitions = bots.templates();
  expect(definitions[0].newSessionPrompt).toBe("Help the user with their requests.");
  expect(
    await bots.preview(
      { name: "example", template: "simple", newSessionPrompt: "" },
      "http://localhost:1234",
    ),
  ).toMatchObject({
    newSession: "echo {{newSessionPrompt}}",
    stateVariables: [],
    reopenSession: null,
  });
  const events = [];
  for await (const event of log.read()) events.push(event);
  expect(events).toHaveLength(0);
  await expect(
    bots.preview(
      { name: "x", template: "simple", config: { unknown: true } },
      "http://localhost:1234",
    ),
  ).rejects.toMatchObject({ status: 400 });
});

test("preview lists state fields from both session modes and passes symbolic prompts to builders", async () => {
  const log = makeLog();
  const variableTemplate = defineDynamicBotTemplate({
    name: "variable",
    configurable: { model: z.enum(["small", "large"]) },
    state: (session) => (session.sessions.length ? { resumed: true } : { initial: true }),
    newSession: (session, _state, config) =>
      `tool --model ${config.model} ${JSON.stringify(session.prompt)}`,
    reopenSession: {
      withinMs: 1000,
      command: (session) => `tool --resume ${JSON.stringify(session.prompt)}`,
    },
  });
  const bots = registry(log, { templates: [variableTemplate] });
  const preview = await bots.preview(
    {
      name: "test",
      template: "variable",
      config: { model: "large" },
      newSessionPrompt: "A very long custom prompt",
      reopenedSessionPrompt: "Continue with custom instructions",
    },
    "http://localhost:1234",
  );
  expect(preview).toEqual({
    newSession: 'tool --model large "{{newSessionPrompt}}"',
    reopenSession: 'tool --resume "{{reopenedSessionPrompt}}"',
    stateVariables: ["initial", "resumed"],
    stateValues: { initial: { value: "true" }, resumed: { value: "true" } },
  });
});

test.each([0, 120000])(
  "persists and replays a reopen window override of %i milliseconds",
  async (withinMs) => {
    const log = makeLog();
    const bots = registry(log);
    expect(bots.templates()[0].withinMs).toBe(60000);
    const created = await bots.create({ name: "custom-window", template: "claude", withinMs });
    expect(bots.get(created.id)!.reopenSession!.withinMs).toBe(withinMs);
    const restored = registry(log);
    await restored.start();
    try {
      expect(restored.get(created.id)!.reopenSession!.withinMs).toBe(withinMs);
      const defaults = await restored.create({ name: "template-window", template: "claude" });
      expect(restored.get(defaults.id)!.reopenSession!.withinMs).toBe(60000);
    } finally {
      restored.stop();
    }
  },
);

test("rejects invalid reopen windows and overrides on templates without reopening", async () => {
  const log = makeLog();
  const simple = defineDynamicBotTemplate({ name: "simple", configurable: {}, newSession: "tool" });
  const bots = registry(log, { templates: [template, simple] });
  for (const withinMs of [-1, Infinity, NaN, "500", null]) {
    await expect(
      bots.create({ name: "invalid", template: "claude", withinMs }),
    ).rejects.toMatchObject({ status: 400 });
    await expect(
      bots.preview({ name: "invalid", template: "claude", withinMs }, "http://localhost:1234"),
    ).rejects.toMatchObject({ status: 400 });
  }
  await expect(
    bots.create({ name: "unsupported", template: "simple", withinMs: 1000 }),
  ).rejects.toMatchObject({ status: 400 });
  const events = [];
  for await (const event of log.read()) events.push(event);
  expect(events).toHaveLength(0);
});

test("rejects a stale editor save without overwriting intervening settings", async () => {
  const bots = registry(makeLog());
  await bots.start();
  try {
    const created = await bots.create({
      name: "shared",
      template: "claude",
      config: { model: "sonnet-5" },
    });
    const editorA = bots.instance(created.id)!;
    const editorB = bots.instance(created.id)!;
    await bots.update(created.id, { ...editorA, config: { model: "opus-5" } });
    await expect(bots.update(created.id, { ...editorB, avatar: "cloud" })).rejects.toMatchObject({
      status: 409,
    });
    expect(bots.instance(created.id)!).toMatchObject({ version: 2, config: { model: "opus-5" } });
    const { version, ...withoutVersion } = bots.instance(created.id)!;
    await expect(bots.update(created.id, withoutVersion)).rejects.toMatchObject({ status: 400 });
    expect(bots.instance(created.id)!.version).toBe(version);
  } finally {
    bots.stop();
  }
});

test.each([false, true])(
  "starts fresh after template changes, including switching back; restart: %s",
  async (restart) => {
    const log = makeLog();
    const definitions = ["first", "second"].map((name) =>
      defineDynamicBotTemplate({
        name,
        configurable: {},
        newSession: () => `${name} new`,
        reopenSession: {
          withinMs: 60000,
          command: (session) => `${name} resume ${session.sessions[0]}`,
        },
      }),
    );
    let bots = registry(log, { templates: definitions });
    await bots.start();
    const created = await bots.create({ name: "helper", template: "first" });
    const tasks: TaskState[] = [];
    const messages: import("../bot.js").ChatMessage[] = [];
    const spawn = vi.spyOn(PtyTerminal.prototype, "spawn").mockResolvedValue(0);
    const makeHost = () =>
      new BotSessionHost({
        attachments: new AttachmentStore(process.cwd()),
        projectRoot: process.cwd(),
        bots: [],
        botRegistry: bots,
        chats: { get: () => ({ bot: created.id, messages }), eventIdOf: (id) => id },
        taskBoard: { all: () => tasks },
        sessionLog: {
          dispatched: async ({ taskId, input }) => {
            tasks.push({
              taskId,
              input,
              taskType: "stelis.bot.session",
              status: "pending",
              correlationId: "chat",
              dispatchedAt: new Date(),
              dispatchPosition: tasks.length + 1,
            });
          },
          claimed: async () => {},
          succeeded: async (id) => {
            tasks.find((task) => task.taskId === id)!.status = "succeeded";
          },
          failed: async (id) => {
            tasks.find((task) => task.taskId === id)!.status = "failed";
          },
        },
      });
    let host = makeHost();
    await host.start("http://localhost:1234");
    const receive = async () => {
      const message = {
        chatId: "chat",
        messageId: String(messages.length),
        from: "user" as const,
        content: "hi",
        at: new Date(1000 + messages.length).toISOString(),
      };
      messages.push(message);
      host.received(message);
      await vi.waitFor(() => expect(host.status("chat").running).toBeUndefined());
    };
    const reboot = async () => {
      await host.stop();
      bots.stop();
      bots = registry(log, { templates: definitions });
      await bots.start();
      host = makeHost();
      await host.start("http://localhost:1234");
    };
    try {
      await receive();
      // Settings-only edits must preserve a compatible conversation.
      await bots.update(created.id, {
        ...bots.instance(created.id)!,
        avatar: "cloud",
        name: "Renamed helper",
      });
      if (restart) await reboot();
      await receive();
      expect(spawn.mock.calls.at(-1)![1].command).toBe(`first resume ${tasks[0]!.taskId}`);
      await bots.update(created.id, { ...bots.instance(created.id)!, template: "second" });
      if (restart) await reboot();
      await receive();
      expect(spawn.mock.calls.at(-1)![1].command).toBe("second new");
      if (restart) await reboot();
      await receive();
      expect(spawn.mock.calls.at(-1)![1].command).toBe(`second resume ${tasks[2]!.taskId}`);
      await bots.update(created.id, { ...bots.instance(created.id)!, template: "first" });
      if (restart) await reboot();
      await receive();
      expect(spawn.mock.calls.at(-1)![1].command).toBe("first new");
      // Switching away and back without sending must still retire the old session.
      await bots.update(created.id, { ...bots.instance(created.id)!, template: "second" });
      await bots.update(created.id, { ...bots.instance(created.id)!, template: "first" });
      if (restart) await reboot();
      await receive();
      expect(spawn.mock.calls.at(-1)![1].command).toBe("first new");
    } finally {
      await host.stop();
      bots.stop();
    }
  },
);

test("renames a bot by stable ID and replays its existing chat history", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChatBoard({ log });
  await board.start();
  const chats = new ChatService({
    attachments: new AttachmentStore(process.cwd()),
    log,
    board,
    bots: [],
    botRegistry: bots,
    sessions: { received: vi.fn() } as any,
    taskBoard: { get: () => undefined },
  });
  chats.start();
  try {
    const created = await bots.create({ name: "Original", template: "claude" });
    expect(created).toHaveProperty("id", expect.any(String));
    expect(created.id).not.toBe(created.name);
    const { chatId } = await chats.open(created.id);
    await chats.receive(chatId, "Keep this message");
    const updated = await bots.update(created.id, { ...created, name: "Renamed" });
    expect(updated).toMatchObject({ id: created.id, name: "Renamed", version: 2 });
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
