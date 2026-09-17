import { afterEach, expect, expectTypeOf, test, vi } from "vitest";
import { z } from "zod";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { ConcurrencyError, type AppendToStream } from "../../event-store/event-store.js";
import { createStelisServer } from "../../server/server.js";
import { stelisEvents } from "../../stelisEvents.js";
import type { TaskService } from "../../tasks/task-service.js";
import { PtyTerminal } from "../../runs/pty-terminal.js";
import { defineBot, renderBotPrompt, resolveBotState, type BotSessionContext } from "../bot.js";
import { BotSessionHost } from "../bot-session-host.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService } from "../chat-service.js";
import { defineDynamicBotTemplate, instantiateDynamicBot } from "../dynamic-bot.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";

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
  const first = instantiateDynamicBot(template, "first", { model: "opus-5", limit: "7" });
  const second = instantiateDynamicBot(template, "second", {});
  const firstState = await resolveBotState(first, context);
  const secondState = await resolveBotState(second, context);
  expect(firstState.limit).toBe(7);
  expect(secondState.limit).toBe(2);
  expect(renderBotPrompt(first, "chat", "run", firstState)).toContain("opus-5");
  expect(renderBotPrompt(second, "chat", "run", secondState)).toContain("sonnet-5");
  expect(() => instantiateDynamicBot(template, "bad", { model: "invalid" } as never)).toThrow(
    z.ZodError,
  );
  expect(() => instantiateDynamicBot(template, "bad", { extra: true } as never)).toThrow(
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

test("saves instances once, rejects conflicts and restores them from the log", async () => {
  const log = makeLog();
  const bots = registry(log, {
    bots: [defineBot({ name: "static", newSession: "true" })],
    reservedNames: ["task"],
  });
  await bots.start();
  try {
    for (const name of ["static", "task"]) {
      await expect(bots.create({ name, template: "claude" })).rejects.toMatchObject({
        status: 409,
      });
    }
    const result = await Promise.allSettled([
      bots.create({ name: "writer", template: "claude", config: { model: "opus-5", limit: "9" } }),
      bots.create({ name: "writer", template: "claude", config: {} }),
    ]);
    expect(result.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(result.find((r) => r.status === "rejected")).toMatchObject({ reason: { status: 409 } });
    expect(bots.get("writer")).toBeDefined();
  } finally {
    bots.stop();
  }
  const restarted = registry(log);
  await restarted.start();
  try {
    const bot = restarted.get("writer")!;
    const state = await resolveBotState(bot, {
      getPendingMessages: () => [],
      getMessages: () => [],
    } as unknown as BotSessionContext);
    expect(state.limit).toBe(9);
    expect(renderBotPrompt(bot, "chat", "run", state)).toContain("opus-5");
    await expect(restarted.create({ name: "writer", template: "claude" })).rejects.toMatchObject({
      status: 409,
    });
  } finally {
    restarted.stop();
  }
});

test("warns and keeps the name reserved when a saved template is unavailable", async () => {
  const log = makeLog();
  await registry(log).create({ name: "saved", template: "claude" });
  const warn = vi.fn();
  const bots = registry(log, { templates: [], warn });
  await bots.start();
  try {
    expect(bots.get("saved")).toBeUndefined();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining('Template "claude" is not configured'),
    );
  } finally {
    bots.stop();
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
    projectRoot: process.cwd(),
    bots: [],
    botRegistry: bots,
    chats: board,
    taskBoard: { all: () => [] },
    sessionLog: {
      dispatched: vi.fn(async () => {}),
      claimed: vi.fn(async () => {}),
      succeeded: vi.fn(async () => {}),
      failed: vi.fn(async () => {}),
    },
  });
  const chats = new ChatService({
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
  const request = async (path: string, body?: unknown) => {
    const response = await fetch(
      `http://127.0.0.1:${port}${path}`,
      body === undefined
        ? {}
        : {
            method: "POST",
            headers: { "content-type": "application/json" },
            body: JSON.stringify(body),
          },
    );
    return { status: response.status, body: (await response.json()) as any };
  };
  try {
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
    expect(
      await request("/api/bots", {
        name: "writer",
        template: "claude",
        config: { model: "opus-5", allowedTools: ["WebSearch"] },
      }),
    ).toMatchObject({ status: 201 });
    expect(await request("/api/bots", { name: "writer", template: "claude" })).toMatchObject({
      status: 409,
    });
    expect(await request("/api/bots")).toMatchObject({ body: { bots: [{ name: "writer" }] } });
    const opened = await request("/api/bots/writer/chats", {});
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
  } finally {
    chats.stop();
    await host.stop();
    await server.close();
    board.stop();
    bots.stop();
  }
});
