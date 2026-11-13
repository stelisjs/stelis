import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { PluginSettings } from "../../../stelis/src/core/plugins/plugin-settings.js";
import { MemoryStore, testGetState, testLog } from "stelisjs/testing";
import type {
  CommandDef,
  Envelope,
  HandlerContext,
  HandlerDef,
  PendingCommand,
  ProcessManagerContext,
} from "stelisjs";
import {
  buildEventRegistry,
  command,
  defineHandler,
  defineProcessManager,
  event,
  EventLog,
  Started,
  stelisEvents,
  ReactionRouter,
} from "stelisjs";
import { z } from "zod";
import { resolveConfig } from "../../../stelis/src/core/config/config.js";
import { createLogGetState } from "../../../stelis/src/core/events/get-state.js";
import { memoryTokens } from "./helpers.js";
import {
  createDiscordPlugin,
  SendMessage,
  ImportMessage,
  FetchMessages,
  MessageSent,
  MessageReceived,
  MissedMessagesReceived,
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

type Plugin = ReturnType<typeof createDiscordPlugin>;

function handlerFor(plugin: Plugin, trigger: CommandDef): HandlerDef {
  return plugin.handlers.find(
    (def): def is HandlerDef => def.trigger.kind === "command" && def.trigger.name === trigger.name,
  )!;
}

function setup() {
  const fetch = vi.fn<typeof globalThis.fetch>();
  vi.stubGlobal("fetch", fetch);
  const plugin = createDiscordPlugin({ token: "test-token" });
  const log = testLog();
  const events: Envelope[] = [];
  const controller = new AbortController();
  const context: HandlerContext & ProcessManagerContext = {
    getState: testGetState(events),
    log: () => {},
    emit: async (pending) => {
      const event = log(pending);
      events.push(event);
      return event;
    },
    sendCommand: (async (pending: PendingCommand, options?: { await?: boolean }) => {
      const command = log(pending);
      const before = events.length;
      const result = await handlerFor(plugin, { name: pending.type } as CommandDef).handler(
        command,
        context,
      );
      return options?.await === false
        ? command
        : { command, status: "done", caused: events.slice(before), result };
    }) as HandlerContext["sendCommand"],
    execute: vi.fn(),
    runs: { succeed: vi.fn(), fail: vi.fn() },
    kill: vi.fn(),
    signal: controller.signal,
    processManagerId: "test",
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
    context.getState = createLogGetState(log);
    fetch.mockImplementation(async () => Response.json(message("100", true)));
    const send = (current = plugin) =>
      handlerFor(current, SendMessage).handler(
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
    context.getState = createLogGetState(log);
    fetch.mockImplementation(async () => Response.json(message("100", true)));

    await handlerFor(plugin, SendMessage).handler(
      envelope(SendMessage.create({ channelId: "42", content: "hello" })),
      context,
    );

    expect(fetch.mock.calls[0]![1]?.headers).toMatchObject({
      Authorization: "Bot managed-token-2",
    });
    expect(JSON.stringify(store.committed)).not.toContain("managed-token");
  });

  test("offers channel message, reply, and missed message trigger templates that load against its own definitions", () => {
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
      expect.objectContaining({
        name: "discord.missedMessages",
        trigger: {
          on: { kind: "event", type: "discord.MissedMessagesReceived", where: { channelId: "" } },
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
    ]);
  });

  function caughtUp(id: string, channelId = "42") {
    return MissedMessagesReceived.create({
      channelId,
      messages: [toPayload({ ...message(id), channel_id: channelId })],
      content: "hello",
    });
  }

  function startedAfter(
    log: ReturnType<typeof testLog>,
    events: Envelope[],
    pending: Parameters<ReturnType<typeof testLog>>[0][],
  ) {
    for (const entry of pending) {
      events.push(log(entry));
    }
    const started = log(Started.create({}));
    events.push(started);
    return started;
  }

  const received = (id: string, channelId = "42") =>
    MessageReceived.create(toPayload({ ...message(id), channel_id: channelId }));
  const catchUp = (plugin: Plugin) => plugin.processManagers.fetchMissedMessages!;

  test("records messages people posted in each channel since the last one received before the latest start as one batch", async () => {
    const { fetch, plugin, log, events, context } = setup();
    const page = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => {
        const id = from + count - 1 - index;
        return message(String(id), id === 102);
      });
    fetch
      .mockResolvedValueOnce(Response.json(page(101, 100)))
      .mockResolvedValueOnce(Response.json(page(201, 1)))
      .mockResolvedValueOnce(Response.json([{ ...message("501"), channel_id: "43" }]));
    const started = startedAfter(log, events, [
      received("90"),
      received("100"),
      received("500", "43"),
    ]);
    events.push(log(received("150")));

    await catchUp(plugin).handler(started, context);

    expect(fetch.mock.calls.map(([url]) => url)).toEqual([
      "https://discord.com/api/v10/channels/42/messages?after=100&limit=100",
      "https://discord.com/api/v10/channels/42/messages?after=200&limit=100",
      "https://discord.com/api/v10/channels/43/messages?after=500&limit=100",
    ]);
    const batches = events.filter(MissedMessagesReceived.is);
    expect(batches.map((batch) => batch.payload.channelId)).toEqual(["42", "43"]);
    const ids = batches[0]!.payload.messages.map((entry) => entry.messageId);
    expect(ids).toHaveLength(99);
    expect(ids.slice(0, 3)).toEqual(["101", "103", "104"]);
    expect(ids).not.toContain("150");
    expect(ids.at(-1)).toBe("201");
    expect(batches[0]!.payload.content).toMatch(
      /^\[2026-09-20T10:00:00Z\] hello\n\n\[2026-09-20T10:00:00Z\] hello/,
    );
    expect(events.filter(MessageReceived.is)).toHaveLength(4);
  });

  test("starts after messages recorded in an earlier batch and records nothing when nothing is new", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(Response.json([message("160", true)]));
    const started = startedAfter(log, events, [received("100"), caughtUp("150")]);

    await catchUp(plugin).handler(started, context);

    expect(fetch.mock.calls[0]![0]).toBe(
      "https://discord.com/api/v10/channels/42/messages?after=150&limit=100",
    );
    expect(events.filter(MissedMessagesReceived.is)).toHaveLength(1);
  });

  test("skips channels with no message received before the latest start and keeps going past a failing channel", async () => {
    const { fetch, plugin, log, events, context } = setup();
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fetch
      .mockResolvedValueOnce(
        Response.json({ message: "Missing Access", code: 50001 }, { status: 403 }),
      )
      .mockResolvedValueOnce(Response.json([{ ...message("101"), channel_id: "43" }]));
    const started = startedAfter(log, events, [received("100", "41"), received("100", "43")]);
    events.push(log(received("300")));

    await catchUp(plugin).handler(started, context);

    expect(fetch).toHaveBeenCalledTimes(2);
    expect(events.filter(MissedMessagesReceived.is).map((batch) => batch.payload.messages)).toEqual(
      [[expect.objectContaining({ channelId: "43", messageId: "101" })]],
    );
    expect(warn).toHaveBeenCalledWith(
      "Discord missed messages in channel 41 were not fetched: Missing Access",
    );
  });

  test("does nothing on the first start", async () => {
    const { fetch, plugin, log, events, context } = setup();
    const started = startedAfter(log, events, []);
    await catchUp(plugin).handler(started, context);
    expect(fetch).not.toHaveBeenCalled();
    expect(events.filter(MissedMessagesReceived.is)).toEqual([]);
  });

  test("does not import a message again once a missed message batch recorded it", async () => {
    const { plugin, log, events, context } = setup();
    events.push(
      log(
        MissedMessagesReceived.create({
          channelId: "42",
          messages: [toPayload(message("101"))],
          content: "hello",
        }),
      ),
    );
    expect(
      await handlerFor(plugin, ImportMessage).handler(
        log(ImportMessage.create(toPayload(message("101")))),
        context,
      ),
    ).toEqual({ received: false });
    expect(events.filter(MessageReceived.is)).toEqual([]);
  });

  test("routes merged commands and host reactions through the live log without duplicate imports", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json([message()]));
    vi.stubGlobal("fetch", fetch);
    const plugin = createDiscordPlugin({ token: "test-token" });
    const Noted = event("Noted", z.object({ messageId: z.string() }));
    const Note = command("Note", z.object({ messageId: z.string() }));
    const loaded = resolveConfig(
      {
        db: "postgres://localhost/test",
        events: { Noted },
        commands: { Note },
        plugins: [plugin],
        processManagers: {
          noteReceived: defineProcessManager({
            trigger: MessageReceived,
            async handler({ payload }, { sendCommand }) {
              await sendCommand(Note.create({ messageId: payload.messageId }));
            },
          }),
        },
        handlers: [
          defineHandler({
            trigger: Note,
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
    const router = new ReactionRouter({
      log,
      processManagers: loaded.config.processManagers,
      handlers: loaded.config.handlers,
      executor: { run: vi.fn(), kill: vi.fn() },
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
    await handlerFor(plugin, SendMessage).handler(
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
    await handlerFor(plugin, FetchMessages).handler(input, context);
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
    await handlerFor(restarted, FetchMessages).handler(input, context);
    expect(events).toHaveLength(4);
    expect(handlerFor(plugin, FetchMessages).concurrency.limit).toBe(1);
  });

  test("keeps large snowflake IDs ordered without floating point rounding", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(
      Response.json([message("999999999999999999"), message("999999999999999998")]),
    );
    await handlerFor(plugin, FetchMessages).handler(
      log(FetchMessages.create({ channelId: "42" })),
      context,
    );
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
      if (options?.method === "POST") {
        return Response.json(message("100", true));
      }
      requested.resolve();
      return response.promise;
    });

    const fetching = handlerFor(plugin, FetchMessages).handler(
      log(FetchMessages.create({ channelId: "42" })),
      context,
    );
    await requested.promise;
    await handlerFor(plugin, SendMessage).handler(
      log(SendMessage.create({ channelId: "42", content: "hello" })),
      context,
    );
    response.resolve(Response.json([message("100", true), message("99")]));

    await fetching;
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
        handlerFor(plugin, SendMessage).handler(
          log(SendMessage.create({ channelId: "42", content: "hello" })),
          context,
        );
      const receive = () =>
        handlerFor(plugin, FetchMessages).handler(
          log(FetchMessages.create({ channelId: "42" })),
          context,
        );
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
      handlerFor(plugin, SendMessage).handler(
        log(SendMessage.create({ channelId: "42", content: "hello" })),
        context,
      ),
    ).rejects.toMatchObject({ status: 500 });
    fetch.mockResolvedValueOnce(Response.json([message()]));
    await handlerFor(plugin, FetchMessages).handler(
      log(FetchMessages.create({ channelId: "42" })),
      context,
    );
    expect(events.map((event) => event.type)).toEqual([MessageReceived.name]);
  });

  test.each([401, 403, 500])(
    "HTTP %s fails without emitting a success or retrying a send",
    async (status) => {
      const { fetch, plugin, log, events, context } = setup();
      fetch.mockResolvedValue(Response.json({ message: "denied", code: 50013 }, { status }));
      await expect(
        handlerFor(plugin, SendMessage).handler(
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
    await handlerFor(plugin, SendMessage).handler(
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
    await expect(handlerFor(plugin, SendMessage).handler(input, context)).rejects.toThrow(
      /DISCORD_BOT_TOKEN/,
    );
    expect(fetch).not.toHaveBeenCalled();
    vi.stubEnv("DISCORD_BOT_TOKEN", "late-token");
    fetch.mockResolvedValue(Response.json(message()));
    await handlerFor(plugin, SendMessage).handler(input, context);
    expect(fetch.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bot late-token" });
  });

  test("rejects malformed API responses before appending a partial batch", async () => {
    const { fetch, plugin, log, events, context } = setup();
    fetch.mockResolvedValue(Response.json([message(), { id: "bad" }]));
    await expect(
      handlerFor(plugin, FetchMessages).handler(
        log(FetchMessages.create({ channelId: "42" })),
        context,
      ),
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
      handlerFor(plugin, SendMessage).handler(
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
