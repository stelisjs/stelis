import { expect, expectTypeOf, test, vi } from "vite-plus/test";
import { z } from "zod";
import { MemoryAttachmentStore } from "../../../testing/memory-attachment-store.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { FakeProcessHost } from "../../../testing/fake-process-host.js";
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
  BotSettingsUpdated,
  stelisEvents,
} from "../../system/events/stelis-events.js";
import {
  ListBots,
  OpenChat,
  SendChatMessage,
  stelisCommands,
  stelisQueries,
  UpdateBotSettings,
} from "../../system/commands/stelis-commands.js";
import { AttachmentUrls } from "../services/attachment-urls.js";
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
import { DynamicBotRegistry } from "../services/dynamic-bot-registry.js";

const settings = {
  model: z.enum(["opus", "sonnet"]).default("opus"),
  effort: z.enum(["low", "high"]).default("low"),
};

const reviewer = defineBot({
  id: "reviewer",
  name: "Reviewer",
  configurable: settings,
  state: (_session, config) => ({ model: config.model }),
  newSessionPrompt: (state, config) =>
    `Review with ${state.model} at ${config.effort}.`,
  newSession: (session, _state, config) => {
    expectTypeOf(config.model).toEqualTypeOf<"opus" | "sonnet">();
    return `new ${config.model} ${config.effort} ${session.prompt}`;
  },
});

const plain = defineBot({ id: "plain", name: "Plain", newSession: "true" });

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

const registry = (log: EventLog, warn?: (message: string) => void) =>
  new DynamicBotRegistry({ log, bots: [reviewer, plain], templates: [], warn });

const context = {
  getPendingMessages: () => [],
  getMessages: () => [],
} as unknown as BotSessionContext;

test("passes a defined bot's default settings to its state and prompt", async () => {
  expect(reviewer.config).toEqual({ model: "opus", effort: "low" });
  const state = await resolveBotState(reviewer, context);
  expect(renderBotPrompt(reviewer, "chat", "run", state)).toContain(
    "Review with opus at low.",
  );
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
      version: 0,
    });
    expect(initial.configurable.properties!.model).toMatchObject({
      enum: ["opus", "sonnet"],
    });

    expect(
      await bots.updateSettings(
        "reviewer",
        { config: { model: "sonnet" }, version: 0 },
        emitTo(log),
      ),
    ).toMatchObject({ config: { model: "sonnet", effort: "low" }, version: 1 });
    expect(bots.get("reviewer")).toMatchObject({
      config: { model: "sonnet", effort: "low" },
    });

    await expect(
      bots.updateSettings(
        "reviewer",
        { config: { effort: "high" }, version: 0 },
        emitTo(log),
      ),
    ).rejects.toMatchObject({ code: "bot_update_conflict" });
    await expect(
      bots.updateSettings(
        "reviewer",
        { config: { model: "haiku" }, version: 1 },
        emitTo(log),
      ),
    ).rejects.toMatchObject({
      code: "invalid_bot_config",
      details: [expect.objectContaining({ path: ["config", "model"] })],
    });
    await expect(
      bots.updateSettings("plain", { config: {}, version: 0 }, emitTo(log)),
    ).rejects.toMatchObject({
      code: "no_bot_settings",
    });
  } finally {
    bots.stop();
  }

  const restored = registry(log);
  await restored.start();
  try {
    expect(restored.settings("reviewer")).toMatchObject({
      config: { model: "sonnet", effort: "low" },
      version: 1,
    });
    expect(restored.get("reviewer")!.config).toEqual({
      model: "sonnet",
      effort: "low",
    });
  } finally {
    restored.stop();
  }
});

test("runs a defined bot with its defaults when saved settings no longer validate", async () => {
  const log = makeLog();
  await log.append(
    BotSettingsUpdated.create({ id: "reviewer", config: { model: "retired" } }),
    {
      origin: "api",
      streamId: "bot-settings:reviewer",
    },
  );
  const warn = vi.fn();
  const bots = registry(log, warn);
  await bots.start();
  try {
    expect(bots.get("reviewer")!.config).toEqual({
      model: "opus",
      effort: "low",
    });
    expect(bots.settings("reviewer")).toMatchObject({ version: 1 });
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining("runs with its defaults"),
    );
  } finally {
    bots.stop();
  }
});

test("starts the next session with settings saved through stelis.UpdateBotSettings", async () => {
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
    bots: [reviewer, plain],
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
  try {
    const { bots: listed } = (await queries.query(ListBots.create({}))) as {
      bots: { id: string; settings?: unknown }[];
    };
    expect(listed).toMatchObject([
      { id: "reviewer", settings: { config: { model: "opus" }, version: 0 } },
      { id: "plain" },
    ]);
    expect(listed[1]!.settings).toBeUndefined();
    expect(
      await send(
        UpdateBotSettings.create({
          bot: "reviewer",
          config: { model: "sonnet", effort: "high" },
          version: 0,
        }),
      ),
    ).toMatchObject({
      status: "done",
      result: { config: { model: "sonnet" }, version: 1 },
    });
    expect(
      await send(
        UpdateBotSettings.create({ bot: "plain", config: {}, version: 0 }),
      ),
    ).toMatchObject({
      status: "rejected",
      reason: 'Bot "plain" has no settings.',
    });

    const opened = await send(OpenChat.create({ bot: "reviewer" }));
    const { chatId } = opened.result as { chatId: string };
    await send(
      SendChatMessage.create({ bot: "reviewer", chatId, content: "hello" }),
    );
    await vi.waitFor(() => expect(processes.specs).toHaveLength(1));
    expect(processes.specs[0]!.command).toContain("new sonnet high");
    expect(processes.specs[0]!.command).toContain(
      "Review with sonnet at high.",
    );
  } finally {
    chats.stop();
    await router.stop();
    await host.stop();
    board.stop();
    bots.stop();
  }
});
