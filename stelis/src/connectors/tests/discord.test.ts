import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildEventRegistry, DEFAULT_STREAM, type EventKind } from "../../event-store/event.js";
import { EventLog, type EventLogStore } from "../../event-store/event-log.js";
import {
  ConcurrencyError,
  type AppendResult,
  type AppendToStream,
  type ReadOptions,
  type StoredEventRow,
} from "../../event-store/event-store.js";
import { stelisEvents } from "../../stelisEvents.js";
import { WorkflowRouter } from "../../tasks/workflow-router.js";
import { defineWorkflow } from "../../tasks/workflow.js";
import {
  discordConnector,
  DiscordJsTransport,
  type DiscordJsModule,
  type DiscordRawMessage,
  type DiscordTransport,
  type DiscordTransportConnectOptions,
} from "../discord.js";

class VersionedMemoryStore implements EventLogStore {
  rows: StoredEventRow[] = [];
  failMessageId?: string;
  failMessageIdAlways?: string;
  messageGate?: Promise<void>;
  messageAppendStarted?: () => void;
  failedMessageAttempts = 0;
  pendingMessageAppends = 0;
  maxPendingMessageAppends = 0;
  #failed = false;

  async append(batch: AppendToStream): Promise<AppendResult[]> {
    const messageId = batch.events
      .map((event) => (event.payload as { messageId?: string } | undefined)?.messageId)
      .find((value) => value !== undefined);
    if (
      messageId !== undefined &&
      (messageId === this.failMessageIdAlways ||
        (messageId === this.failMessageId && !this.#failed))
    ) {
      this.#failed = true;
      this.failedMessageAttempts++;
      throw new Error("database unavailable");
    }

    if (messageId !== undefined && this.messageGate !== undefined) {
      this.pendingMessageAppends++;
      this.maxPendingMessageAppends = Math.max(
        this.maxPendingMessageAppends,
        this.pendingMessageAppends,
      );
      this.messageAppendStarted?.();
      try {
        await this.messageGate;
      } finally {
        this.pendingMessageAppends--;
      }
    }

    const streamId = batch.streamId ?? DEFAULT_STREAM;
    const current = this.rows.filter((row) => row.streamId === streamId).length;
    if (typeof batch.expectedVersion === "number" && batch.expectedVersion !== current) {
      throw new ConcurrencyError(streamId, batch.expectedVersion, current);
    }
    return batch.events.map((event, index) => {
      const version = streamId === DEFAULT_STREAM ? null : current + index + 1;
      const globalPosition = this.rows.length + 1;
      this.rows.push({
        globalPosition,
        streamId,
        version,
        kind: event.kind ?? "event",
        type: event.type,
        payload: event.payload,
        metadata: event.metadata,
        createdAt: new Date(),
      });
      return { position: globalPosition, version };
    });
  }

  async readLast(type: string): Promise<StoredEventRow | undefined> {
    return this.rows.findLast((row) => row.type === type && row.kind === "event");
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    for (const row of this.rows) {
      if (row.globalPosition <= (options.fromPosition ?? 0)) continue;
      if (options.types !== undefined && !options.types.includes(row.type)) continue;
      if (options.kinds !== undefined && !options.kinds.includes(row.kind)) continue;
      if (options.streamId !== undefined && row.streamId !== options.streamId) continue;
      if (options.streamIdPrefix !== undefined && !row.streamId.startsWith(options.streamIdPrefix))
        continue;
      yield row;
    }
  }
}

class FakeDiscordTransport implements DiscordTransport {
  readonly history: Map<string, DiscordRawMessage[]>;
  readonly unreadable = new Set<string>();
  readonly onConnectMessages: DiscordRawMessage[] = [];
  sent: unknown[] = [];
  connectedToken?: string;
  stopped = false;
  fetchCalls = 0;
  activeFetches = 0;
  maxActiveFetches = 0;
  fetchGate?: Promise<void>;
  #options?: DiscordTransportConnectOptions;
  #now = Date.parse("2026-01-01T00:00:00.000Z");

  constructor(history: Map<string, DiscordRawMessage[]> = new Map()) {
    this.history = history;
  }

  async connect(options: DiscordTransportConnectOptions): Promise<void> {
    this.connectedToken = options.token;
    this.#options = options;
    for (const message of this.onConnectMessages) this.emit(message);
  }

  async stop(): Promise<void> {
    this.stopped = true;
  }

  async currentBoundary(channelId: string) {
    const latest = [...(this.history.get(channelId) ?? [])].sort(newest)[0];
    return latest === undefined
      ? { timestamp: new Date(this.#now).toISOString() }
      : { messageId: latest.messageId, timestamp: latest.timestamp };
  }

  async assertHistoryReadable(channelId: string): Promise<void> {
    if (this.unreadable.has(channelId)) {
      const error = new Error("Missing Access") as Error & { code: number };
      error.code = 50_001;
      throw error;
    }
  }

  async fetchMessages(channelId: string, before?: string): Promise<DiscordRawMessage[]> {
    this.fetchCalls++;
    this.activeFetches++;
    this.maxActiveFetches = Math.max(this.maxActiveFetches, this.activeFetches);
    try {
      await this.fetchGate;
      return [...(this.history.get(channelId) ?? [])]
        .sort(newest)
        .filter((message) => before === undefined || BigInt(message.messageId) < BigInt(before))
        .slice(0, 100);
    } finally {
      this.activeFetches--;
    }
  }

  async resolveDirectMessageChannel(userId: string): Promise<string> {
    return `9${userId}`;
  }

  async send(channelId: string, content: string): Promise<string> {
    this.sent.push({ channelId, content });
    return "sent-1";
  }

  async reply(channelId: string, messageId: string, content: string): Promise<string> {
    this.sent.push({ channelId, messageId, content });
    return "reply-1";
  }

  emit(message: DiscordRawMessage): void {
    this.history.set(message.channelId, [...(this.history.get(message.channelId) ?? []), message]);
    this.#options?.onMessage(message);
  }

  reconnect(): void {
    this.#options?.onReconnect();
  }

  gatewayError(error: unknown): void {
    this.#options?.onGatewayError(error);
  }
}

function newest(a: DiscordRawMessage, b: DiscordRawMessage): number {
  return Number(BigInt(b.messageId) - BigInt(a.messageId));
}

function message(
  id: number,
  options: {
    channelId?: string;
    authorId?: string;
    dm?: boolean;
    content?: string;
    timestamp?: string;
  } = {},
): DiscordRawMessage {
  const channelId = options.channelId ?? "100";
  const authorId = options.authorId ?? "200";
  return {
    messageId: String(id),
    channelId,
    guildId: options.dm ? undefined : "500",
    authorId,
    author: { id: authorId, username: `user-${authorId}` },
    content: options.content ?? `message ${id}`,
    timestamp:
      options.timestamp ??
      new Date(Date.parse("2026-01-01T00:00:00.000Z") + id * 1_000).toISOString(),
    url: `https://discord.com/channels/500/${channelId}/${id}`,
    attachments: [],
    isDirectMessage: options.dm ?? false,
    messageType: 0,
  };
}

function logFor(
  store: VersionedMemoryStore,
  trigger: ReturnType<ReturnType<typeof discordConnector>["messages"]>,
) {
  return new EventLog({
    store,
    registry: buildEventRegistry({ ...stelisEvents, DiscordMessage: trigger }),
  });
}

async function imported(log: EventLog, type: string) {
  const found = [];
  for await (const event of log.read({ types: [type] })) found.push(event);
  return found;
}

function deferred(): { promise: Promise<void>; resolve(): void } {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function eventually(assertion: () => void | Promise<void>, timeout = 3_000): Promise<void> {
  const deadline = Date.now() + timeout;
  let lastError: unknown;
  do {
    try {
      await assertion();
      return;
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  } while (Date.now() < deadline);
  throw lastError;
}

describe("discordConnector", () => {
  let store: VersionedMemoryStore;

  beforeEach(() => {
    store = new VersionedMemoryStore();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("does not resolve credentials or create a transport while defining triggers", () => {
    let tokenCalls = 0;
    let transportCalls = 0;
    const discord = discordConnector({
      id: "team",
      token: () => {
        tokenCalls++;
        return "secret";
      },
      transport: () => {
        transportCalls++;
        return new FakeDiscordTransport();
      },
    });

    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    expect(trigger.source.definition).toMatchObject({
      kind: "channel",
      catchUp: true,
      startFrom: "now",
    });
    expect(tokenCalls).toBe(0);
    expect(transportCalls).toBe(0);
    expect(() => discord.messages({ id: "bad", channels: ["general"] })).toThrow(
      /accepts IDs, not names/,
    );
    expect(() =>
      discordConnector({ id: "bad", token: () => "secret", ingestionBufferLimit: 0 }),
    ).toThrow(/positive integer/);
  });

  test("imports duplicate live delivery once and sends replies through the same bot", async () => {
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);

    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    const live = message(1);
    transport.emit(live);
    transport.emit(live);
    await expect(discord.send({ channelId: "100", content: "hello" })).resolves.toBe("sent-1");
    await expect(
      discord.reply(trigger.schema.parse({ ...live, connectionId: "team" }), "ack"),
    ).resolves.toBe("reply-1");
    await discord.stop();

    const events = await imported(log, trigger.name);
    expect(events).toHaveLength(1);
    expect(events[0]!.payload).toMatchObject({ connectionId: "team", messageId: "1" });
    expect(transport.sent).toEqual([
      { channelId: "100", content: "hello" },
      { channelId: "100", messageId: "1", content: "ack" },
    ]);
    await expect(discord.reply(events[0]!.payload as never, "after stop")).rejects.toThrow(
      /not running/,
    );
    expect(transport.stopped).toBe(true);
  });

  test("routes an imported message through the existing workflow router", async () => {
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);
    let handled!: (messageId: string) => void;
    const result = new Promise<string>((resolve) => {
      handled = resolve;
    });
    const workflow = defineWorkflow({
      name: "reply",
      trigger,
      async handler(event) {
        handled(event.payload.messageId);
      },
    });
    const router = new WorkflowRouter({
      log,
      workflows: [workflow],
      executor: {
        async run() {
          throw new Error("no steps expected");
        },
      },
    });

    await router.start();
    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    transport.emit(message(4));
    await expect(result).resolves.toBe("4");
    await discord.stop();
    router.stop();
  });

  test("keeps overlapping subscriptions and bot identities independent", async () => {
    const teamTransport = new FakeDiscordTransport();
    const alertsTransport = new FakeDiscordTransport();
    const team = discordConnector({
      id: "team",
      token: () => "team-secret",
      transport: () => teamTransport,
    });
    const alerts = discordConnector({
      id: "alerts",
      token: () => "alerts-secret",
      transport: () => alertsTransport,
    });
    const teamFirst = team.messages({ id: "first", channels: ["100"] });
    const teamSecond = team.messages({ id: "second", channels: ["100"] });
    const alertMessages = alerts.messages({ id: "first", channels: ["100"] });
    const log = new EventLog({
      store,
      registry: buildEventRegistry({
        ...stelisEvents,
        TeamFirst: teamFirst,
        TeamSecond: teamSecond,
        AlertMessages: alertMessages,
      }),
    });

    await team.start({ log, subscriptions: [teamFirst, teamSecond], diagnostic() {} });
    await alerts.start({ log, subscriptions: [alertMessages], diagnostic() {} });
    teamTransport.emit(message(1));
    alertsTransport.emit(message(1));
    await team.stop();
    await alerts.stop();

    expect(await imported(log, teamFirst.name)).toHaveLength(1);
    expect(await imported(log, teamSecond.name)).toHaveLength(1);
    expect(await imported(log, alertMessages.name)).toHaveLength(1);
    expect(teamTransport.connectedToken).toBe("team-secret");
    expect(alertsTransport.connectedToken).toBe("alerts-secret");
  });

  test("skips old messages on first start and recovers messages sent while stopped", async () => {
    const history = new Map([["100", [message(1)]]]);
    const firstTransport = new FakeDiscordTransport(history);
    const first = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => firstTransport,
    });
    const firstTrigger = first.messages({ id: "requests", channels: ["100"] });
    await first.start({
      log: logFor(store, firstTrigger),
      subscriptions: [firstTrigger],
      diagnostic() {},
    });
    await first.stop();

    history.get("100")!.push(message(2));
    const secondTransport = new FakeDiscordTransport(history);
    const second = discordConnector({
      id: "team",
      token: () => "rotated",
      transport: () => secondTransport,
    });
    const secondTrigger = second.messages({ id: "requests", channels: ["100"] });
    const secondLog = logFor(store, secondTrigger);
    await second.start({ log: secondLog, subscriptions: [secondTrigger], diagnostic() {} });
    await second.stop();

    const events = await imported(secondLog, secondTrigger.name);
    expect(events.map((event) => event.payload)).toEqual([
      expect.objectContaining({ messageId: "2" }),
    ]);
    expect(secondTransport.connectedToken).toBe("rotated");
  });

  test("starts catch-up when enabled later and honors an explicit initial date", async () => {
    const history = new Map([["100", [message(1)]]]);
    const liveTransport = new FakeDiscordTransport(history);
    const liveOnly = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => liveTransport,
    });
    const liveTrigger = liveOnly.messages({ id: "requests", channels: ["100"], catchUp: false });
    const liveLog = logFor(store, liveTrigger);
    await liveOnly.start({ log: liveLog, subscriptions: [liveTrigger], diagnostic() {} });
    liveTransport.emit(message(2));
    await liveOnly.stop();
    history.get("100")!.push(message(3));

    const catchingUp = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => new FakeDiscordTransport(history),
    });
    const catchUpTrigger = catchingUp.messages({
      id: "requests",
      channels: ["100"],
      catchUp: true,
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const catchUpLog = logFor(store, catchUpTrigger);
    await catchingUp.start({ log: catchUpLog, subscriptions: [catchUpTrigger], diagnostic() {} });
    await catchingUp.stop();

    const events = await imported(catchUpLog, catchUpTrigger.name);
    expect(
      new Set(events.map((event) => (event.payload as { messageId: string }).messageId)),
    ).toEqual(new Set(["1", "2", "3"]));
  });

  test("repeats an interrupted multi-page scan without duplicates", async () => {
    const messages = Array.from({ length: 205 }, (_, index) => message(index + 1));
    const history = new Map([["100", messages]]);
    store.failMessageId = "105";

    const interrupted = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => new FakeDiscordTransport(history),
    });
    const interruptedTrigger = interrupted.messages({
      id: "archive",
      channels: ["100"],
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const firstLog = logFor(store, interruptedTrigger);
    await interrupted.start({
      log: firstLog,
      subscriptions: [interruptedTrigger],
      diagnostic() {},
    });
    await interrupted.stop();

    const resumed = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => new FakeDiscordTransport(history),
    });
    const resumedTrigger = resumed.messages({
      id: "archive",
      channels: ["100"],
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const resumedLog = logFor(store, resumedTrigger);
    await resumed.start({ log: resumedLog, subscriptions: [resumedTrigger], diagnostic() {} });
    await resumed.stop();

    const events = await imported(resumedLog, resumedTrigger.name);
    expect(events).toHaveLength(205);
    expect(
      new Set(events.map((event) => (event.payload as { messageId: string }).messageId)).size,
    ).toBe(205);
  });

  test("filtered history advances its checkpoint and missing permissions do not", async () => {
    const history = new Map([["100", [message(1, { authorId: "201" })]]]);
    const transport = new FakeDiscordTransport(history);
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({
      id: "filtered",
      channels: ["100"],
      from: ["202"],
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const log = logFor(store, trigger);
    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    await discord.stop();
    expect(
      store.rows.filter((row) => row.type === "stelis.ConnectorCheckpointAdvanced"),
    ).toHaveLength(1);
    expect(await imported(log, trigger.name)).toHaveLength(0);

    const deniedStore = new VersionedMemoryStore();
    const deniedTransport = new FakeDiscordTransport(history);
    deniedTransport.unreadable.add("100");
    const denied = discordConnector({
      id: "denied",
      token: () => "secret",
      transport: () => deniedTransport,
    });
    const deniedTrigger = denied.messages({
      id: "requests",
      channels: ["100"],
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    await denied.start({
      log: logFor(deniedStore, deniedTrigger),
      subscriptions: [deniedTrigger],
      diagnostic() {},
    });
    await denied.stop();
    expect(deniedStore.rows.some((row) => row.type === "stelis.ConnectorCheckpointAdvanced")).toBe(
      false,
    );
  });

  test("discovers an unrestricted DM conversation and validates outbound text", async () => {
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.directMessages({ id: "inbox" });
    const log = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: trigger }),
    });
    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    transport.emit(message(1, { channelId: "300", authorId: "201", dm: true }));
    await expect(discord.send({ channelId: "300", content: "" })).rejects.toThrow(/1 to 2000/);
    await discord.stop();

    expect(await imported(log, trigger.name)).toHaveLength(1);
    expect(store.rows.some((row) => row.type === "stelis.ConnectorConversationDiscovered")).toBe(
      true,
    );
  });

  test("recovers a failed first DM from its inclusive boundary without importing older DMs", async () => {
    const timestamp = "2026-01-01T00:00:02.000Z";
    const old = message(1, { channelId: "300", authorId: "201", dm: true, timestamp });
    const firstMessage = message(2, {
      channelId: "300",
      authorId: "201",
      dm: true,
      timestamp,
    });
    const history = new Map([["300", [old]]]);
    store.failMessageId = "2";

    const firstTransport = new FakeDiscordTransport(history);
    const first = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => firstTransport,
    });
    const firstTrigger = first.directMessages({ id: "inbox" });
    const firstLog = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: firstTrigger }),
    });
    await first.start({ log: firstLog, subscriptions: [firstTrigger], diagnostic() {} });
    firstTransport.emit(firstMessage);
    await first.stop();
    expect(await imported(firstLog, firstTrigger.name)).toHaveLength(0);
    expect(
      store.rows.find((row) => row.type === "stelis.ConnectorChannelInitialized")?.payload,
    ).toMatchObject({ boundary: { messageId: "2", includeMessage: true } });

    const resumedTransport = new FakeDiscordTransport(history);
    const resumed = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => resumedTransport,
    });
    const resumedTrigger = resumed.directMessages({ id: "inbox" });
    const resumedLog = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: resumedTrigger }),
    });
    await resumed.start({ log: resumedLog, subscriptions: [resumedTrigger], diagnostic() {} });
    resumedTransport.reconnect();
    await eventually(() => expect(resumedTransport.fetchCalls).toBeGreaterThan(1));
    await resumed.stop();

    const events = await imported(resumedLog, resumedTrigger.name);
    expect(events.map((event) => (event.payload as { messageId: string }).messageId)).toEqual([
      "2",
    ]);
  });

  test("recovers a transient live failure and keeps matching subscriptions independent", async () => {
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const first = discord.messages({ id: "first", channels: ["100"] });
    const second = discord.messages({ id: "second", channels: ["100"] });
    const log = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, First: first, Second: second }),
    });
    store.failMessageId = "1";

    await discord.start({ log, subscriptions: [first, second], diagnostic() {} });
    transport.emit(message(1));
    transport.emit(message(2));
    await eventually(async () => {
      expect(await imported(log, first.name)).toHaveLength(2);
      expect(await imported(log, second.name)).toHaveLength(2);
    });
    await discord.stop();

    expect(
      new Set((await imported(log, first.name)).map((event) => event.payload.messageId)),
    ).toEqual(new Set(["1", "2"]));
    expect(
      new Set((await imported(log, second.name)).map((event) => event.payload.messageId)),
    ).toEqual(new Set(["1", "2"]));
  });

  test("bounds repeated recovery failures, preserves the checkpoint, and cancels reconnect work on stop", async () => {
    const transport = new FakeDiscordTransport();
    const diagnostics: string[] = [];
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);
    await discord.start({
      log,
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry.message);
      },
    });
    const checkpointsBefore = store.rows.filter(
      (row) => row.type === "stelis.ConnectorCheckpointAdvanced",
    ).length;
    store.failMessageIdAlways = "1";
    vi.useFakeTimers();

    transport.emit(message(1));
    await vi.advanceTimersByTimeAsync(8_000);
    expect(store.failedMessageAttempts).toBe(6);
    expect(
      store.rows.filter((row) => row.type === "stelis.ConnectorCheckpointAdvanced"),
    ).toHaveLength(checkpointsBefore);
    expect(diagnostics.some((entry) => entry.includes("paused after 5 failed attempts"))).toBe(
      true,
    );

    transport.reconnect();
    await discord.stop();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(store.failedMessageAttempts).toBe(6);
  });

  test("bounds the live queue and recovers overflow from Discord history", async () => {
    const gate = deferred();
    const started = deferred();
    const diagnostics: string[] = [];
    store.messageGate = gate.promise;
    store.messageAppendStarted = started.resolve;
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
      ingestionBufferLimit: 2,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);
    await discord.start({
      log,
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry.message);
      },
    });

    transport.emit(message(1));
    await started.promise;
    for (let id = 2; id <= 8; id++) transport.emit(message(id));
    expect(store.pendingMessageAppends).toBe(1);
    expect(diagnostics.filter((entry) => entry.includes("ingestion buffer is full"))).toHaveLength(
      1,
    );

    gate.resolve();
    await eventually(async () => {
      expect(await imported(log, trigger.name)).toHaveLength(8);
    }, 5_000);
    await discord.stop();
    expect(store.maxPendingMessageAppends).toBeLessThanOrEqual(2);
    expect(
      new Set((await imported(log, trigger.name)).map((event) => event.payload.messageId)).size,
    ).toBe(8);
  });

  test("recovers startup-buffer overflow without treating those messages as old history", async () => {
    const diagnostics: string[] = [];
    const transport = new FakeDiscordTransport();
    transport.onConnectMessages.push(message(1), message(2), message(3));
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
      ingestionBufferLimit: 1,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);

    await discord.start({
      log,
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry.message);
      },
    });
    await discord.stop();

    expect(
      new Set((await imported(log, trigger.name)).map((event) => event.payload.messageId)),
    ).toEqual(new Set(["1", "2", "3"]));
    expect(diagnostics.filter((entry) => entry.includes("ingestion buffer is full"))).toHaveLength(
      1,
    );
  });

  test("reports live-only overflow without claiming history recovery", async () => {
    const gate = deferred();
    const started = deferred();
    const diagnostics: string[] = [];
    store.messageGate = gate.promise;
    store.messageAppendStarted = started.resolve;
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
      ingestionBufferLimit: 1,
    });
    const trigger = discord.messages({
      id: "requests",
      channels: ["100"],
      catchUp: false,
    });
    const log = logFor(store, trigger);
    await discord.start({
      log,
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry.message);
      },
    });

    transport.emit(message(1));
    await started.promise;
    transport.emit(message(2));
    transport.emit(message(3));
    gate.resolve();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(diagnostics.filter((entry) => entry.includes("no history recovery"))).toHaveLength(1);

    const secondGate = deferred();
    const secondStarted = deferred();
    store.messageGate = secondGate.promise;
    store.messageAppendStarted = secondStarted.resolve;
    transport.emit(message(4));
    await secondStarted.promise;
    transport.emit(message(5));
    transport.emit(message(6));
    secondGate.resolve();
    await discord.stop();

    expect(diagnostics.filter((entry) => entry.includes("no history recovery"))).toHaveLength(2);
    expect(diagnostics.some((entry) => entry.includes("recovery was scheduled"))).toBe(false);
    expect((await imported(log, trigger.name)).map((event) => event.payload.messageId)).toEqual([
      "1",
      "2",
      "4",
      "5",
    ]);
  });

  test("reports gateway failures after readiness as error diagnostics", async () => {
    const transport = new FakeDiscordTransport();
    const diagnostics: { level: string; status: string; message: string }[] = [];
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    await discord.start({
      log: logFor(store, trigger),
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry);
      },
    });

    transport.gatewayError(
      new Error("Discord gateway closed with code 4004 and will not reconnect."),
    );
    await discord.stop();

    expect(diagnostics).toContainEqual(
      expect.objectContaining({
        level: "error",
        status: "gateway-error",
        message: "Discord gateway closed with code 4004 and will not reconnect.",
      }),
    );
  });

  test("scans at most recoveryConcurrency channels at a time on start and on reconnect", async () => {
    const channels = ["101", "102", "103", "104", "105"];
    const history = new Map(
      channels.map((channelId) => [channelId, [message(Number(channelId), { channelId })]]),
    );
    const transport = new FakeDiscordTransport(history);
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
      recoveryConcurrency: 2,
    });
    const trigger = discord.messages({
      id: "many",
      channels,
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const log = logFor(store, trigger);

    const startGate = deferred();
    transport.fetchGate = startGate.promise;
    const starting = discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    await eventually(() => expect(transport.activeFetches).toBe(2));
    expect(transport.fetchCalls).toBe(2);
    startGate.resolve();
    await starting;
    expect(transport.maxActiveFetches).toBe(2);
    expect(transport.fetchCalls).toBe(5);
    expect(await imported(log, trigger.name)).toHaveLength(5);

    const reconnectGate = deferred();
    transport.fetchCalls = 0;
    transport.maxActiveFetches = 0;
    transport.fetchGate = reconnectGate.promise;
    transport.reconnect();
    await eventually(() => expect(transport.activeFetches).toBe(2));
    expect(transport.fetchCalls).toBe(2);
    reconnectGate.resolve();
    await eventually(() => expect(transport.fetchCalls).toBe(5));
    await discord.stop();
    expect(transport.maxActiveFetches).toBe(2);
  });

  test("re-tracks persisted DM conversations on start and coalesces a first-seen DM scan with a reconnect", async () => {
    const old = message(1, { channelId: "300", authorId: "201", dm: true });
    const history = new Map([["300", [old]]]);
    const transport = new FakeDiscordTransport(history);
    const discord = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.directMessages({ id: "inbox", startFrom: "2025-12-31T00:00:00.000Z" });
    const log = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: trigger }),
    });
    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });

    const gate = deferred();
    transport.fetchGate = gate.promise;
    transport.emit(message(2, { channelId: "300", authorId: "201", dm: true }));
    await eventually(() => expect(transport.activeFetches).toBe(1));
    transport.reconnect();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(transport.maxActiveFetches).toBe(1);
    expect(transport.fetchCalls).toBe(1);
    gate.resolve();
    await eventually(async () => expect(await imported(log, trigger.name)).toHaveLength(2));
    await discord.stop();

    history.get("300")!.push(message(3, { channelId: "300", authorId: "201", dm: true }));
    const resumedTransport = new FakeDiscordTransport(history);
    const resumed = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => resumedTransport,
    });
    const resumedTrigger = resumed.directMessages({
      id: "inbox",
      startFrom: "2025-12-31T00:00:00.000Z",
    });
    const resumedLog = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: resumedTrigger }),
    });
    await resumed.start({ log: resumedLog, subscriptions: [resumedTrigger], diagnostic() {} });
    await resumed.stop();

    expect(
      new Set(
        (await imported(resumedLog, resumedTrigger.name)).map(
          (event) => (event.payload as { messageId: string }).messageId,
        ),
      ),
    ).toEqual(new Set(["1", "2", "3"]));
  });

  test("bounds overflow discovery bookkeeping for new DM conversations", async () => {
    const gate = deferred();
    const started = deferred();
    const diagnostics: string[] = [];
    store.messageGate = gate.promise;
    store.messageAppendStarted = started.resolve;
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "personal",
      token: () => "secret",
      transport: () => transport,
      ingestionBufferLimit: 1,
      dmDiscoveryLimit: 1,
    });
    const trigger = discord.directMessages({ id: "inbox" });
    const log = new EventLog({
      store,
      registry: buildEventRegistry({ ...stelisEvents, DiscordDm: trigger }),
    });
    await discord.start({
      log,
      subscriptions: [trigger],
      diagnostic(entry) {
        diagnostics.push(entry.message);
      },
    });

    transport.emit(message(1, { channelId: "301", authorId: "201", dm: true }));
    await started.promise;
    transport.emit(message(2, { channelId: "302", authorId: "202", dm: true }));
    transport.emit(message(3, { channelId: "303", authorId: "203", dm: true }));
    gate.resolve();
    await discord.stop();

    expect(diagnostics.some((entry) => entry.includes("DM discovery limit of 1"))).toBe(true);
    expect((await imported(log, trigger.name)).map((event) => event.payload.messageId)).toEqual([
      "1",
      "2",
    ]);
  });

  test("coalesces reconnect recovery and imports an unobserved disconnect interval", async () => {
    const transport = new FakeDiscordTransport();
    const discord = discordConnector({
      id: "team",
      token: () => "secret",
      transport: () => transport,
    });
    const trigger = discord.messages({ id: "requests", channels: ["100"] });
    const log = logFor(store, trigger);
    await discord.start({ log, subscriptions: [trigger], diagnostic() {} });
    expect(transport.fetchCalls).toBe(1);

    transport.history.set("100", [message(1)]);
    const gate = deferred();
    transport.fetchCalls = 0;
    transport.maxActiveFetches = 0;
    transport.fetchGate = gate.promise;
    transport.reconnect();
    transport.reconnect();
    transport.reconnect();
    await eventually(() => expect(transport.fetchCalls).toBe(1));
    expect(transport.maxActiveFetches).toBe(1);
    gate.resolve();
    await eventually(async () => expect(await imported(log, trigger.name)).toHaveLength(1));
    await discord.stop();

    expect(transport.fetchCalls).toBe(1);
    expect(await imported(log, trigger.name)).toHaveLength(1);
  });
});

const EMPTY_CHANNEL_ID = "175928847299117063";
const EMPTY_CHANNEL_CREATED_AT = "2016-04-30T11:18:25.796Z";

class AdapterClient {
  static latest?: AdapterClient;
  static destroyed = deferred();
  readonly channels = {
    async fetch(id: string) {
      return {
        id,
        isTextBased: () => true,
        messages: {
          async fetch() {
            return new Map();
          },
        },
      };
    },
  };
  readonly users = {
    async fetch() {
      return undefined;
    },
  };
  readonly #listeners = new Map<string, Set<(...args: unknown[]) => void>>();
  user = {};

  constructor(_options: unknown) {
    AdapterClient.latest = this;
  }

  listenerCount(event: string): number {
    return this.#listeners.get(event)?.size ?? 0;
  }

  on(event: string, listener: (...args: unknown[]) => void): this {
    const listeners = this.#listeners.get(event) ?? new Set();
    listeners.add(listener);
    this.#listeners.set(event, listeners);
    return this;
  }

  once(event: string, listener: (...args: unknown[]) => void): this {
    const once = (...args: unknown[]) => {
      this.off(event, once);
      listener(...args);
    };
    return this.on(event, once);
  }

  off(event: string, listener: (...args: unknown[]) => void): this {
    this.#listeners.get(event)?.delete(listener);
    return this;
  }

  emit(event: string, ...args: unknown[]): void {
    for (const listener of [...(this.#listeners.get(event) ?? [])]) listener(...args);
  }

  async login(): Promise<string> {
    this.emit("shardReady", 0);
    this.emit("clientReady");
    this.emit("ready");
    return "token";
  }

  async destroy(): Promise<void> {
    await AdapterClient.destroyed.promise;
  }
}

function discordJsModule(clientReadyEvent: string): DiscordJsModule {
  return {
    Client: AdapterClient,
    Events: { ClientReady: clientReadyEvent },
    GatewayIntentBits: { Guilds: 1, GuildMessages: 2, MessageContent: 3, DirectMessages: 4 },
    Partials: { Channel: 1 },
    PermissionsBitField: { Flags: { ViewChannel: 1n, ReadMessageHistory: 2n } },
  } as unknown as DiscordJsModule;
}

async function connectAdapter(
  transport: DiscordJsTransport,
  listeners: Partial<Pick<DiscordTransportConnectOptions, "onReconnect" | "onGatewayError">> = {},
): Promise<void> {
  await transport.connect({
    token: "secret",
    guildMessages: true,
    directMessages: true,
    onMessage() {},
    onReconnect: listeners.onReconnect ?? (() => {}),
    onGatewayError: listeners.onGatewayError ?? (() => {}),
  });
}

describe("DiscordJsTransport", () => {
  beforeEach(() => {
    AdapterClient.destroyed = deferred();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  test("ignores initial shard readiness and reports resume and later fresh sessions", async () => {
    const reconnects: string[] = [];
    const transport = new DiscordJsTransport(async () => discordJsModule("clientReady"));

    await connectAdapter(transport, {
      onReconnect() {
        reconnects.push("reconnect");
      },
    });
    expect(reconnects).toHaveLength(0);

    AdapterClient.latest!.emit("shardResume", 0);
    AdapterClient.latest!.emit("shardReady", 0);
    AdapterClient.latest!.emit("shardReady", 0);
    expect(reconnects).toHaveLength(3);
    AdapterClient.destroyed.resolve();
    await transport.stop();
  });

  test("waits for readiness under the name the installed discord.js uses and never the deprecated one", async () => {
    const current = new DiscordJsTransport(async () => discordJsModule("clientReady"));
    await connectAdapter(current);
    expect(AdapterClient.latest!.listenerCount("ready")).toBe(0);

    const legacy = new DiscordJsTransport(async () => discordJsModule("ready"));
    await connectAdapter(legacy);
    expect(AdapterClient.latest!.listenerCount("clientReady")).toBe(0);

    AdapterClient.destroyed.resolve();
    await Promise.all([current.stop(), legacy.stop()]);
  });

  test("routes shard errors and unrecoverable disconnects to the gateway error callback", async () => {
    const errors: string[] = [];
    const transport = new DiscordJsTransport(async () => discordJsModule("clientReady"));
    await connectAdapter(transport, {
      onGatewayError(error) {
        errors.push(error instanceof Error ? error.message : String(error));
      },
    });

    AdapterClient.latest!.emit("shardError", new Error("socket hang up"), 0);
    AdapterClient.latest!.emit("shardDisconnect", { code: 4004, reason: "", wasClean: true }, 0);
    expect(errors).toEqual([
      "socket hang up",
      "Discord gateway closed with code 4004 and will not reconnect.",
    ]);
    AdapterClient.destroyed.resolve();
    await transport.stop();
  });

  test("stop resolves only after the client has been destroyed", async () => {
    const transport = new DiscordJsTransport(async () => discordJsModule("clientReady"));
    await connectAdapter(transport);

    let stopped = false;
    const stopping = transport.stop().then(() => {
      stopped = true;
    });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(stopped).toBe(false);
    AdapterClient.destroyed.resolve();
    await stopping;
    expect(stopped).toBe(true);
  });

  test("anchors an empty channel's boundary to the channel snowflake rather than the host clock", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-03-01T12:00:00.000Z"));
    const transport = new DiscordJsTransport(async () => discordJsModule("clientReady"));
    await connectAdapter(transport);

    await expect(transport.currentBoundary(EMPTY_CHANNEL_ID)).resolves.toEqual({
      timestamp: EMPTY_CHANNEL_CREATED_AT,
    });
    AdapterClient.destroyed.resolve();
    await transport.stop();
  });
});
