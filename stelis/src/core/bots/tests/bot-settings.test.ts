import { expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
import { createStelisServer } from "../../../adapters/http/app.js";
import { buildEventRegistry } from "../../events/event.js";
import { EventLog } from "../../events/event-log.js";
import { ConcurrencyError, type AppendToStream } from "../../events/ports.js";
import type { RunService } from "../../runs/run-service.js";
import { BotSettingsUpdated, stelisEvents } from "../../system/stelis-events.js";
import { AttachmentUrls } from "../attachment-urls.js";
import { defineBot, renderBotPrompt, resolveBotState, type BotSessionContext } from "../bot.js";
import { BotSessionHost } from "../bot-session-host.js";
import { ChatBoard } from "../chat-board.js";
import { ChatService } from "../chat-service.js";
import { DynamicBotRegistry } from "../dynamic-bot-registry.js";

const settings = {
  model: z.enum(["opus", "sonnet"]).default("opus"),
  effort: z.enum(["low", "high"]).default("low"),
};

const reviewer = defineBot({
  id: "reviewer",
  name: "Reviewer",
  configurable: settings,
  state: (_session, config) => ({ model: config.model }),
  newSessionPrompt: (state, config) => `Review with ${state.model} at ${config.effort}.`,
  newSession: (session, _state, config) => {
    expectTypeOf(config.model).toEqualTypeOf<"opus" | "sonnet">();
    return `new ${config.model} ${config.effort} ${session.prompt}`;
  },
  reopenSession: {
    withinMs: 60_000,
    command: (session, _state, config) => `resume ${config.model} ${session.sessions[0]}`,
  },
});

const plain = defineBot({ id: "plain", name: "Plain", newSession: "true" });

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

const registry = (log: EventLog, warn?: (message: string) => void) =>
  new DynamicBotRegistry({ log, bots: [reviewer, plain], templates: [], warn });

const context = {
  getPendingMessages: () => [],
  getMessages: () => [],
} as unknown as BotSessionContext;

test("passes a defined bot's default settings to its state and prompt", async () => {
  expect(reviewer.config).toEqual({ model: "opus", effort: "low" });
  const state = await resolveBotState(reviewer, context);
  expect(renderBotPrompt(reviewer, "chat", "run", state)).toContain("Review with opus at low.");
});

test("rejects configurable fields without defaults", () => {
  expect(() =>
    defineBot({
      id: "bad",
      name: "Bad",
      configurable: { model: z.string(), effort: z.string().default("low") },
      newSession: "true",
    }),
  ).toThrow(/configurable fields need defaults: model/);
});

test("saves settings over a defined bot's defaults, rejects stale or invalid saves, and replays them", async () => {
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  try {
    expect(bots.settings("plain")).toBeUndefined();
    const initial = bots.settings("reviewer")!;
    expect(initial).toMatchObject({
      config: { model: "opus", effort: "low" },
      withinMs: 60_000,
      version: 0,
    });
    expect(initial.configurable.properties!.model).toMatchObject({ enum: ["opus", "sonnet"] });

    expect(
      await bots.updateSettings("reviewer", {
        config: { model: "sonnet" },
        withinMs: 0,
        version: 0,
      }),
    ).toMatchObject({ config: { model: "sonnet", effort: "low" }, withinMs: 0, version: 1 });
    expect(bots.get("reviewer")).toMatchObject({
      config: { model: "sonnet", effort: "low" },
      reopenSession: { withinMs: 0 },
    });

    await expect(
      bots.updateSettings("reviewer", { config: { effort: "high" }, version: 0 }),
    ).rejects.toMatchObject({ code: "bot_update_conflict" });
    await expect(
      bots.updateSettings("reviewer", { config: { model: "haiku" }, version: 1 }),
    ).rejects.toMatchObject({
      code: "invalid_bot_config",
      details: [expect.objectContaining({ path: ["config", "model"] })],
    });
    await expect(bots.updateSettings("plain", { config: {}, version: 0 })).rejects.toMatchObject({
      code: "no_bot_settings",
    });
    await expect(
      bots.updateSettings("reviewer", { config: {}, withinMs: -1, version: 1 }),
    ).rejects.toMatchObject({ code: "invalid_bot_config" });
  } finally {
    bots.stop();
  }

  const restored = registry(log);
  await restored.start();
  try {
    expect(restored.settings("reviewer")).toMatchObject({
      config: { model: "sonnet", effort: "low" },
      withinMs: 0,
      version: 1,
    });
    expect(restored.get("reviewer")!.config).toEqual({ model: "sonnet", effort: "low" });
  } finally {
    restored.stop();
  }
});

test("runs a defined bot with its defaults when saved settings no longer validate", async () => {
  const log = makeLog();
  await log.append(BotSettingsUpdated.create({ id: "reviewer", config: { model: "retired" } }), {
    origin: "api",
    streamId: "bot-settings:reviewer",
  });
  const warn = vi.fn();
  const bots = registry(log, warn);
  await bots.start();
  try {
    expect(bots.get("reviewer")!.config).toEqual({ model: "opus", effort: "low" });
    expect(bots.settings("reviewer")).toMatchObject({ version: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("runs with its defaults"));
  } finally {
    bots.stop();
  }
});

test("starts the next session with settings saved through HTTP", async () => {
  const processes = new FakeProcessHost();
  const log = makeLog();
  const bots = registry(log);
  await bots.start();
  const board = new ChatBoard({ log });
  await board.start();
  const host = new BotSessionHost({
    attachmentUrls: new AttachmentUrls(new MemoryAttachmentStore()),
    processes,
    bots: [reviewer, plain],
    botRegistry: bots,
    chats: board,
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
    bots: [reviewer, plain],
    botRegistry: bots,
    sessions: host,
    runBoard: { get: () => undefined },
  });
  const server = createStelisServer({
    log,
    events: new Map(),
    chats,
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  await host.start(`http://localhost:${port}`);
  chats.start();
  const request = async (path: string, body?: unknown, method = "POST") => {
    const response = await fetch(
      `http://127.0.0.1:${port}${path}`,
      body === undefined
        ? {}
        : { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    );
    return { status: response.status, body: (await response.json()) as any };
  };
  try {
    const listed = await request("/api/bots");
    expect(listed.body.bots).toMatchObject([
      { id: "reviewer", settings: { config: { model: "opus" }, version: 0 } },
      { id: "plain" },
    ]);
    expect(listed.body.bots[1].settings).toBeUndefined();
    expect(
      await request(
        "/api/bots/reviewer/settings",
        { config: { model: "sonnet", effort: "high" }, withinMs: 0, version: 0 },
        "PUT",
      ),
    ).toMatchObject({ status: 200, body: { config: { model: "sonnet" }, version: 1 } });
    expect(
      await request("/api/bots/plain/settings", { config: {}, version: 0 }, "PUT"),
    ).toMatchObject({ status: 404, body: { error: { code: "no_bot_settings" } } });

    const { chatId } = (await request("/api/bots/reviewer/chats", {})).body;
    await request(`/api/chats/${chatId}/messages`, { content: "hello" });
    await vi.waitFor(() => expect(processes.specs).toHaveLength(1));
    expect(processes.specs[0]!.command).toContain("new sonnet high");
    expect(processes.specs[0]!.command).toContain("Review with sonnet at high.");
  } finally {
    chats.stop();
    await host.stop();
    await server.close();
    board.stop();
    bots.stop();
  }
});
