import { afterEach, describe, expect, test, vi } from "vitest";
import { PluginSettings } from "../../../stelis/src/config/plugin-settings.js";
import { testLog } from "stelisjs/testing";
import type { Envelope, PendingCommand, WorkflowContext } from "stelisjs";
import {
  buildEventRegistry,
  defineHandler,
  event,
  EventLog,
  stelisEvents,
  WorkflowRouter,
} from "stelisjs";
import { z } from "zod";
import { resolveConfig } from "../../../stelis/src/config/config.js";
import { createLogFold } from "../../../stelis/src/event-store/fold.js";
import { MemoryStore } from "../../../stelis/test/helpers/memory-store.js";
import { memoryTokens } from "./helpers.js";
import {
  createDiscordPlugin,
  SendMessage,
  ImportMessage,
  FetchMessages,
  MessageSent,
  MessageReceived,
} from "../config.js";
import { toPayload } from "../schemas.js";

function message(id = "100", bot = false) {
  return {
    id,
    channel_id: "42",
    author: { id: "7", bot },
    content: "hello",
    timestamp: "2026-09-20T10:00:00Z",
  };
}

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const plugin = createDiscordPlugin({ token: "test-token" });
  const log = testLog();
  const events: Envelope[] = [];
  const controller = new AbortController();
  const context: WorkflowContext = {
    fold: async (reducer, initial) => events.reduce(reducer, initial),
    emit: async (pending) => {
      const event = log(pending);
      events.push(event);
      return event;
    },
    send: (async (pending: PendingCommand, options?: { await?: boolean }) => {
      const command = log(pending);
      const before = events.length;
      const handler = plugin.handlers.find((handler) => handler.trigger.name === pending.type)!;
      const result = await handler.handler(command, context);
      return options?.await
        ? { command, status: "done", caused: events.slice(before), result }
        : command;
    }) as WorkflowContext["send"],
    execute: vi.fn(),
    tasks: {},
    signal: controller.signal,
    workflowId: "test",
  };
  return { fetch, plugin, log, events, context, controller };
}

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Discord plugin", () => {
  test("reads the latest settings event for each send and after reconstructing the plugin", async () => {
    const { fetch, log: envelope, events, context } = setup();
    vi.stubEnv("DISCORD_BOT_TOKEN", "environment-token");
    const plugin = createDiscordPlugin({ token: "option-token" });
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(plugin.events),
      secrets: memoryTokens(),
    });
    const settings = new PluginSettings([plugin], log);
    context.fold = createLogFold(log);
    fetch.mockImplementation(async () => Response.json(message("100", true)));
    const send = (current = plugin) =>
      current.handlers[0].handler(
        envelope(SendMessage.create({ channelId: "42", content: "hello" })),
        context,
      );
    await settings.save("discord", { values: { token: " saved-token " } });
    await send();
    await settings.save("discord", { values: { token: "replacement" } });
    await send();
    await send(createDiscordPlugin({ token: "option-token" }));
    expect(fetch.mock.calls.map((call) => call[1]?.headers)).toMatchObject([
      { Authorization: "Bot saved-token" },
      { Authorization: "Bot replacement" },
      { Authorization: "Bot replacement" },
    ]);
    expect(JSON.stringify(events)).not.toMatch(/saved-token|replacement/);
  });

  test("a settings event holding a secret reference authenticates with the resolved token", async () => {
    const { fetch, log: envelope, context } = setup();
    const plugin = createDiscordPlugin();
    const store = new MemoryStore();
    const log = new EventLog({
      store,
      registry: buildEventRegistry(plugin.events),
      secrets: { "discord.token": { get: async ({ version }) => ` managed-token-${version} ` } },
    });
    await log.append(
      {
        type: "discord.SettingsChanged",
        payload: { token: { secretRef: "discord.token", version: 2 } },
      },
      { origin: "seedData" },
    );
    context.fold = createLogFold(log);
    fetch.mockImplementation(async () => Response.json(message("100", true)));

    await plugin.handlers[0].handler(
      envelope(SendMessage.create({ channelId: "42", content: "hello" })),
      context,
    );

    expect(fetch.mock.calls[0]![1]?.headers).toMatchObject({
      Authorization: "Bot managed-token-2",
    });
    expect(JSON.stringify(store.committed)).not.toContain("managed-token");
  });

  test("offers channel message and reply trigger templates that load against its own definitions", () => {
    const plugin = createDiscordPlugin({ token: "test-token" });
    const loaded = resolveConfig(
      { db: "postgres://localhost/test", events: {}, plugins: [plugin] },
      "test/config.ts",
    );
    expect(loaded.config.triggerTemplates).toEqual([
      expect.objectContaining({
        name: "discord.channelMessage",
        trigger: {
          on: {
            kind: "event",
            type: "discord.MessageReceived",
            where: { channelId: "", authorIsBot: false },
          },
          dispatch: {
            type: "stelis.SendChatMessage",
            payload: {
              bot: "",
              content: "{{payload.content}}",
              attachments: "{{payload.attachments}}",
            },
          },
        },
      }),
      expect.objectContaining({
        name: "discord.replyToChannel",
        trigger: {
          on: { kind: "event", type: "stelis.ChatMessageSent", where: { bot: "" } },
          dispatch: {
            type: "discord.SendMessage",
            payload: { channelId: "", content: "{{payload.content}}" },
          },
        },
      }),
    ]);
  });

  test("routes merged commands and host reactions through the live log without duplicate imports", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json([message()]));
    vi.stubGlobal("fetch", fetch);
    const plugin = createDiscordPlugin({ token: "test-token" });
    const Noted = event("Noted", z.object({ messageId: z.string() }));
    const loaded = resolveConfig(
      {
        db: "postgres://localhost/test",
        events: { Noted },
        plugins: [plugin],
        handlers: [
          defineHandler({
            trigger: MessageReceived,
            async handler({ payload }, { emit }) {
              await emit(Noted.create({ messageId: payload.messageId }));
            },
          }),
        ],
      },
      "test/config.ts",
    );
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry({ ...loaded.config.events, ...stelisEvents }),
      commands: loaded.commands,
    });
    const router = new WorkflowRouter({
      log,
      workflows: loaded.config.workflows,
      handlers: loaded.config.handlers,
      executor: { run: vi.fn() },
    });
    await router.start();
    try {
      const inputs = await log.append(
        [FetchMessages.create({ channelId: "42" }), FetchMessages.create({ channelId: "42" })],
        { origin: "test" },
      );
      const outcomes = await Promise.all(
        inputs.map((input) => router.awaitCommand(input, AbortSignal.timeout(2000))),
      );
      expect(outcomes.map((outcome) => outcome.status)).toEqual(["done", "done"]);
      expect(outcomes.map((outcome) => outcome.result?.received)).toEqual([1, 0]);
      await vi.waitFor(async () => {
        expect(await Array.fromAsync(log.read({ types: ["Noted"] }))).toHaveLength(1);
      });
      const received = await Array.fromAsync(log.read({ types: [MessageReceived.name] }));
      expect(received).toHaveLength(1);
      const imports = await Array.fromAsync(
        log.read({ kinds: ["command"], types: [ImportMessage.name] }),
      );
      expect(imports).toHaveLength(2);
      expect(imports[0].causationId).toBe(inputs[0].id);
      expect(received[0].causationId).toBe(imports[0].id);
      expect(received[0].correlationId).toBe(inputs[0].correlationId);
    } finally {
      await router.stop();
    }
  });
  test("sends a reply with bot authentication and records Discord's response", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(Response.json(message("100", true)));
    await plugin.handlers[0].handler(
      log(SendMessage.create({ channelId: "42", content: "hello", replyTo: "99" })),
      context,
    );
    const [url, request] = fetch.mock.calls[0];
    expect(url).toBe("https://discord.com/api/v10/channels/42/messages");
    expect(request?.headers).toMatchObject({ Authorization: "Bot test-token" });
    expect(JSON.parse(request!.body as string)).toEqual({
      content: "hello",
      allowed_mentions: { parse: [], replied_user: false },
      message_reference: { message_id: "99" },
    });
    expect(events).toMatchObject([
      {
        type: "discord.MessageSent",
        payload: { messageId: "100", channelId: "42", authorIsBot: true },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain("test-token");
  });

  test("imports oldest first, includes sent messages, and skips repeated receipts across restarts", async () => {
    const { fetch, plugin, log, events, context } = setup();
    events.push(log(MessageSent.create(toPayload(message("100", true)))));
    fetch.mockImplementation(async () =>
      Response.json([message("102", true), message("101"), message("100", true)]),
    );
    const input = log(FetchMessages.create({ channelId: "42", after: "99" }));
    expect(await plugin.workflows[0].handler(input, context)).toEqual({
      received: 3,
      failedMessageIds: [],
      fetched: 3,
      lastMessageId: "102",
    });
    expect(fetch.mock.calls[0][0]).toBe(
      "https://discord.com/api/v10/channels/42/messages?limit=100&after=99",
    );
    expect(events.map((event) => (event.payload as { messageId: string }).messageId)).toEqual([
      "100",
      "100",
      "101",
      "102",
    ]);
    const restarted = createDiscordPlugin({ token: "test-token" });
    expect(await restarted.workflows[0].handler(input, context)).toEqual({
      received: 0,
      failedMessageIds: [],
      fetched: 3,
      lastMessageId: "102",
    });
    expect(events).toHaveLength(4);
    expect(plugin.workflows[0].concurrency?.limit).toBe(1);
  });

  test("keeps large snowflake IDs ordered without floating point rounding", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(
      Response.json([message("999999999999999999"), message("999999999999999998")]),
    );
    await plugin.workflows[0].handler(log(FetchMessages.create({ channelId: "42" })), context);
    expect(events.map((event) => (event.payload as { messageId: string }).messageId)).toEqual([
      "999999999999999998",
      "999999999999999999",
    ]);
  });

  test("records a receipt even when the send was saved while history was pending", async () => {
    const { fetch, plugin, log, events, context } = setup();
    const requested = Promise.withResolvers<void>();
    const response = Promise.withResolvers<Response>();
    fetch.mockImplementation(async (_, options) => {
      if (options?.method === "POST") return Response.json(message("100", true));
      requested.resolve();
      return response.promise;
    });

    const fetching = plugin.workflows[0].handler(
      log(FetchMessages.create({ channelId: "42" })),
      context,
    );
    await requested.promise;
    await plugin.handlers[0].handler(
      log(SendMessage.create({ channelId: "42", content: "hello" })),
      context,
    );
    response.resolve(Response.json([message("100", true), message("99")]));

    expect(await fetching).toEqual({
      received: 2,
      failedMessageIds: [],
      fetched: 2,
      lastMessageId: "100",
    });
    expect(events.filter(MessageReceived.is).map((event) => event.payload.messageId)).toEqual([
      "99",
      "100",
    ]);
    expect(events.filter(MessageSent.is)).toHaveLength(1);
  });

  test.each([MessageSent, MessageReceived])(
    "a pending $name append does not block recording the other event",
    async (blocked) => {
      const { fetch, plugin, log, events, context } = setup();
      const appending = Promise.withResolvers<void>();
      const releaseAppend = Promise.withResolvers<void>();
      const emit = context.emit;
      context.emit = async (pending) => {
        if (pending.type === blocked.name) {
          appending.resolve();
          await releaseAppend.promise;
        }
        return emit(pending);
      };
      fetch.mockImplementation(async (_, options) =>
        Response.json(options?.method === "POST" ? message("100", true) : [message("100", true)]),
      );
      const send = () =>
        plugin.handlers[0].handler(
          log(SendMessage.create({ channelId: "42", content: "hello" })),
          context,
        );
      const receive = () =>
        plugin.workflows[0].handler(log(FetchMessages.create({ channelId: "42" })), context);
      const sentFirst = blocked === MessageSent;
      const first = sentFirst ? send() : receive();
      await appending.promise;
      const second = sentFirst ? receive() : send();
      try {
        await vi.waitFor(() =>
          expect(events.map((event) => event.type)).toEqual([
            sentFirst ? MessageReceived.name : MessageSent.name,
          ]),
        );
        await second;
      } finally {
        releaseAppend.resolve();
        await Promise.all([first, second]);
      }
      expect(events.map((event) => event.type)).toEqual([
        sentFirst ? MessageReceived.name : MessageSent.name,
        blocked.name,
      ]);
      expect(events.map((event) => (event.payload as { messageId: string }).messageId)).toEqual([
        "100",
        "100",
      ]);
    },
  );

  test("a failed send does not block later imports", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValueOnce(new Response("error", { status: 500 }));
    await expect(
      plugin.handlers[0].handler(
        log(SendMessage.create({ channelId: "42", content: "hello" })),
        context,
      ),
    ).rejects.toMatchObject({ status: 500 });
    fetch.mockResolvedValueOnce(Response.json([message()]));
    expect(
      await plugin.workflows[0].handler(log(FetchMessages.create({ channelId: "42" })), context),
    ).toEqual({ received: 1, failedMessageIds: [], fetched: 1, lastMessageId: "100" });
    expect(events.map((event) => event.type)).toEqual([MessageReceived.name]);
  });

  test.each([401, 403, 500])(
    "HTTP %s fails without emitting a success or retrying a send",
    async (status) => {
      const { fetch, plugin, log, events, context } = setup();
      fetch.mockResolvedValue(Response.json({ message: "denied", code: 50013 }, { status }));
      await expect(
        plugin.handlers[0].handler(
          log(SendMessage.create({ channelId: "42", content: "hi" })),
          context,
        ),
      ).rejects.toMatchObject({ status });
      expect(events).toEqual([]);
      expect(fetch).toHaveBeenCalledTimes(1);
    },
  );

  test("the SDK waits and retries Discord rate limits without recording an extra send", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch
      .mockResolvedValueOnce(
        Response.json(
          { message: "rate limited", retry_after: 0.001 },
          {
            status: 429,
            headers: { "retry-after": "0.001" },
          },
        ),
      )
      .mockResolvedValueOnce(Response.json(message("100", true)));
    await plugin.handlers[0].handler(
      log(SendMessage.create({ channelId: "42", content: "hello" })),
      context,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(events.filter(MessageSent.is)).toHaveLength(1);
  });

  test("credentials are optional at load time and required only when a command runs", async () => {
    vi.stubEnv("DISCORD_BOT_TOKEN", "");
    const { fetch, log, context } = setup();
    const plugin = createDiscordPlugin();
    const input = log(SendMessage.create({ channelId: "42", content: "hi" }));
    await expect(plugin.handlers[0].handler(input, context)).rejects.toThrow(/DISCORD_BOT_TOKEN/);
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("DISCORD_BOT_TOKEN", "late-token");
    fetch.mockResolvedValue(Response.json(message()));
    await plugin.handlers[0].handler(input, context);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bot late-token" });
  });

  test("rejects malformed API responses before appending a partial batch", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(Response.json([message(), { id: "bad" }]));
    await expect(
      plugin.workflows[0].handler(log(FetchMessages.create({ channelId: "42" })), context),
    ).rejects.toThrow();
    expect(events).toEqual([]);
  });

  test("passes shutdown cancellation to Discord requests", async () => {
    const { fetch, plugin, log, context, controller } = setup();
    fetch.mockImplementation(async (_, request) => {
      controller.abort();
      request!.signal!.throwIfAborted();
      return Response.json(message());
    });
    await expect(
      plugin.handlers[0].handler(
        log(SendMessage.create({ channelId: "42", content: "hi" })),
        context,
      ),
    ).rejects.toThrow();
    expect(fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  test("validates channel IDs, message length, and page size", () => {
    expect(() => SendMessage.create({ channelId: "../users", content: "hi" })).toThrow();
    expect(() => SendMessage.create({ channelId: "42", content: "x".repeat(2001) })).toThrow();
    expect(() => FetchMessages.create({ channelId: "42", limit: 101 })).toThrow();
  });
});
