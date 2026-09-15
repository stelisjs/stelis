import { z } from "zod";
import {
  connectorEvent,
  connectorEventName,
  type Connector,
  type ConnectorDiagnostic,
  type ConnectorStartContext,
  type ConnectorTriggerDef,
} from "./connector.js";
import { ConnectorIngestion, type ConnectorBoundary } from "./ingestion.js";

const DISCORD_TEXT_LIMIT = 2_000;
const HISTORY_PAGE_SIZE = 100;
const LIVE_BUFFER_LIMIT = 10_000;
const DM_DISCOVERY_LIMIT = 10_000;
const RECOVERY_CONCURRENCY = 4;
const RECOVERY_ATTEMPTS = 5;
const RECOVERY_BACKOFF_MS = 250;
const DISCORD_EPOCH_MS = 1_420_070_400_000;
const snowflake = z.string().regex(/^\d+$/, "Expected a Discord ID.");

const attachmentSchema = z.object({
  id: snowflake,
  name: z.string(),
  size: z.number().int().nonnegative(),
  url: z.string(),
  contentType: z.string().optional(),
  width: z.number().int().nonnegative().optional(),
  height: z.number().int().nonnegative().optional(),
});

export const discordMessageSchema = z.object({
  connectionId: z.string(),
  messageId: snowflake,
  channelId: snowflake,
  guildId: snowflake.optional(),
  authorId: snowflake,
  author: z.object({
    id: snowflake,
    username: z.string(),
    globalName: z.string().optional(),
    displayName: z.string().optional(),
    avatarUrl: z.string().optional(),
  }),
  content: z.string(),
  timestamp: z.string().datetime({ offset: true }),
  url: z.string(),
  replyTo: z
    .object({
      messageId: snowflake,
      channelId: snowflake,
      guildId: snowflake.optional(),
    })
    .optional(),
  attachments: z.array(attachmentSchema),
});

export type DiscordMessage = z.infer<typeof discordMessageSchema>;

export interface DiscordMessageSubscriptionOptions {
  id: string;
  channels: readonly string[];
  from?: readonly string[];
  catchUp?: boolean;
  startFrom?: "now" | string;
}

export interface DiscordDirectMessageSubscriptionOptions {
  id: string;
  from?: readonly string[];
  catchUp?: boolean;
  startFrom?: "now" | string;
}

export interface DiscordRawMessage extends Omit<DiscordMessage, "connectionId"> {
  isDirectMessage: boolean;
  authorIsBot?: boolean;
  webhookId?: string;
  messageType?: number;
}

export interface DiscordTransportConnectOptions {
  token: string;
  guildMessages: boolean;
  directMessages: boolean;
  onMessage(message: DiscordRawMessage): void;
  onReconnect(): void;
  onGatewayError(error: unknown): void;
}

export interface DiscordTransport {
  connect(options: DiscordTransportConnectOptions): Promise<void>;
  stop(): Promise<void>;
  currentBoundary(channelId: string): Promise<ConnectorBoundary>;
  assertHistoryReadable(channelId: string): Promise<void>;
  fetchMessages(channelId: string, before?: string): Promise<DiscordRawMessage[]>;
  resolveDirectMessageChannel(userId: string): Promise<string>;
  send(channelId: string, content: string): Promise<string>;
  reply(channelId: string, messageId: string, content: string): Promise<string>;
}

export interface DiscordConnectorOptions {
  id: string;
  token: () => string | Promise<string>;
  transport?: () => DiscordTransport;
  ingestionBufferLimit?: number;
  dmDiscoveryLimit?: number;
  recoveryConcurrency?: number;
}

export interface DiscordConnector extends Connector {
  messages(
    options: DiscordMessageSubscriptionOptions,
  ): ConnectorTriggerDef<string, typeof discordMessageSchema>;
  directMessages(
    options: DiscordDirectMessageSubscriptionOptions,
  ): ConnectorTriggerDef<string, typeof discordMessageSchema>;
  send(message: { channelId: string; content: string }): Promise<string>;
  reply(message: DiscordMessage, content: string): Promise<string>;
}

type NormalizedSubscription =
  | {
      kind: "channel";
      id: string;
      channels: string[];
      from?: string[];
      catchUp: boolean;
      startFrom: "now" | string;
    }
  | {
      kind: "dm";
      id: string;
      from?: string[];
      catchUp: boolean;
      startFrom: "now" | string;
    };

interface ActiveSubscription {
  trigger: ConnectorTriggerDef;
  definition: NormalizedSubscription;
}

interface TrackedChannel {
  subscription: ActiveSubscription;
  channelId: string;
  userId?: string;
  discoveryBoundary?: ConnectorBoundary;
}

interface RecoveryState {
  channel: TrackedChannel;
  attempts: number;
  rerun: boolean;
  timer?: ReturnType<typeof setTimeout>;
  running?: Promise<void>;
}

export function discordConnector(options: DiscordConnectorOptions): DiscordConnector {
  return new DiscordConnection(options);
}

class DiscordConnection implements DiscordConnector {
  readonly id: string;
  readonly provider = "discord";
  readonly #token: DiscordConnectorOptions["token"];
  readonly #transportFactory: () => DiscordTransport;
  readonly #ingestionBufferLimit: number;
  readonly #dmDiscoveryLimit: number;
  readonly #recoverySlots: Semaphore;

  #transport?: DiscordTransport;
  #context?: ConnectorStartContext;
  #ingestion?: ConnectorIngestion;
  #subscriptions: ActiveSubscription[] = [];
  #tracked = new Map<string, TrackedChannel>();
  #prepared = new Set<string>();
  #dynamicDmKeys = new Set<string>();
  #buffer: DiscordRawMessage[] = [];
  #liveQueue: DiscordRawMessage[] = [];
  #liveDrain?: Promise<void>;
  #recoveries = new Map<string, RecoveryState>();
  #recoveryRuns = new Set<Promise<void>>();
  #reportedOverflow = new Set<string>();
  #reportedLoss = new Set<string>();
  #dmDiscoveryOverflowReported = false;
  #accepting = false;
  #connected = false;
  #stopping = false;

  constructor(options: DiscordConnectorOptions) {
    if (options.id.trim().length === 0)
      throw new TypeError("Discord connector id cannot be empty.");
    if (typeof options.token !== "function")
      throw new TypeError("Discord connector token must be a function.");
    this.id = options.id;
    this.#token = options.token;
    this.#transportFactory = options.transport ?? (() => new DiscordJsTransport());
    this.#ingestionBufferLimit = positiveLimit(
      options.ingestionBufferLimit ?? LIVE_BUFFER_LIMIT,
      "ingestionBufferLimit",
    );
    this.#dmDiscoveryLimit = positiveLimit(
      options.dmDiscoveryLimit ?? DM_DISCOVERY_LIMIT,
      "dmDiscoveryLimit",
    );
    this.#recoverySlots = new Semaphore(
      positiveLimit(options.recoveryConcurrency ?? RECOVERY_CONCURRENCY, "recoveryConcurrency"),
    );
  }

  messages(
    options: DiscordMessageSubscriptionOptions,
  ): ConnectorTriggerDef<string, typeof discordMessageSchema> {
    const definition: NormalizedSubscription = {
      kind: "channel",
      id: requireId(options.id, "subscription"),
      channels: uniqueIds(options.channels, "channels"),
      from: optionalIds(options.from, "from"),
      catchUp: options.catchUp ?? true,
      startFrom: startFrom(options.startFrom),
    };
    return this.#trigger(definition);
  }

  directMessages(
    options: DiscordDirectMessageSubscriptionOptions,
  ): ConnectorTriggerDef<string, typeof discordMessageSchema> {
    const definition: NormalizedSubscription = {
      kind: "dm",
      id: requireId(options.id, "subscription"),
      from: optionalIds(options.from, "from"),
      catchUp: options.catchUp ?? true,
      startFrom: startFrom(options.startFrom),
    };
    return this.#trigger(definition);
  }

  #trigger(
    definition: NormalizedSubscription,
  ): ConnectorTriggerDef<string, typeof discordMessageSchema> {
    const name = connectorEventName(this.provider, this.id, definition.id);
    return connectorEvent(name, discordMessageSchema, {
      connector: this,
      connectionId: this.id,
      provider: this.provider,
      subscriptionId: definition.id,
      definition,
    });
  }

  async start(context: ConnectorStartContext): Promise<void> {
    if (this.#connected) throw new Error(`Discord connector "${this.id}" is already started.`);
    this.#tracked.clear();
    this.#prepared.clear();
    this.#dynamicDmKeys.clear();
    this.#buffer = [];
    this.#liveQueue = [];
    this.#liveDrain = undefined;
    this.#clearRecoveries();
    this.#reportedOverflow.clear();
    this.#reportedLoss.clear();
    this.#dmDiscoveryOverflowReported = false;
    this.#accepting = false;
    this.#context = context;
    this.#ingestion = new ConnectorIngestion(context.log);
    this.#subscriptions = context.subscriptions.map((trigger) => ({
      trigger,
      definition: trigger.source.definition as NormalizedSubscription,
    }));
    this.#stopping = false;
    this.#connected = true;

    if (this.#subscriptions.length === 0) {
      this.#diagnostic("ready", "No subscriptions use this connection.");
      return;
    }

    this.#diagnostic("connecting", "Connecting to Discord.");
    const token = await this.#token();
    if (typeof token !== "string" || token.length === 0) {
      throw new Error(`Discord connector "${this.id}" token callback returned an empty token.`);
    }

    const guildMessages = this.#subscriptions.some(
      ({ definition }) => definition.kind === "channel",
    );
    const directMessages = this.#subscriptions.some(({ definition }) => definition.kind === "dm");
    this.#transport = this.#transportFactory();
    await this.#transport.connect({
      token,
      guildMessages,
      directMessages,
      onMessage: (message) => this.#receive(message),
      onReconnect: () => this.#requestAllRecoveries(true),
      onGatewayError: (error) =>
        this.#diagnostic("gateway-error", reason(error), undefined, undefined, "error"),
    });
    this.#diagnostic("connected", "Connected to Discord.");

    await this.#prepareConfiguredChannels();
    this.#accepting = true;
    const buffered = this.#buffer;
    this.#buffer = [];
    for (const message of buffered) this.#enqueueLive(message);
    this.#startPendingRecoveries();
    await this.#waitForLiveDrain();
    this.#diagnostic("ready", "Ready for messages.");
  }

  async stop(): Promise<void> {
    if (!this.#connected) return;
    this.#stopping = true;
    this.#accepting = false;
    this.#cancelRecoveryTimers();
    try {
      await this.#waitForLiveDrain();
      await this.#transport?.stop();
      await Promise.allSettled([...this.#recoveryRuns]);
    } finally {
      this.#clearRecoveries();
      this.#transport = undefined;
      this.#connected = false;
      this.#diagnostic("stopped", "Disconnected from Discord.");
    }
  }

  async send(message: { channelId: string; content: string }): Promise<string> {
    validateContent(message.content);
    return await this.#requireTransport().send(message.channelId, message.content);
  }

  async reply(message: DiscordMessage, content: string): Promise<string> {
    validateContent(content);
    if (message.connectionId !== this.id) {
      throw new Error(
        `Cannot reply through Discord connector "${this.id}" to a message from connector "${message.connectionId}".`,
      );
    }
    return await this.#requireTransport().reply(message.channelId, message.messageId, content);
  }

  #requireTransport(): DiscordTransport {
    if (!this.#connected || this.#transport === undefined || this.#stopping) {
      throw new Error(`Discord connector "${this.id}" is not running.`);
    }
    return this.#transport;
  }

  #receive(message: DiscordRawMessage): void {
    if (this.#stopping) return;
    if (!this.#accepting) {
      if (this.#buffer.length < this.#ingestionBufferLimit) this.#buffer.push(message);
      else this.#handleOverflow(message);
      return;
    }
    this.#enqueueLive(message);
  }

  #enqueueLive(message: DiscordRawMessage): void {
    if (this.#liveQueue.length >= this.#ingestionBufferLimit) {
      this.#handleOverflow(message);
      return;
    }
    this.#liveQueue.push(message);
    if (this.#liveDrain === undefined) this.#liveDrain = this.#drainLiveQueue();
  }

  async #drainLiveQueue(): Promise<void> {
    try {
      while (this.#liveQueue.length > 0) {
        const message = this.#liveQueue.shift()!;
        try {
          await this.#importLive(message);
        } catch (error) {
          this.#diagnostic("channel-error", reason(error), undefined, message.channelId, "error");
        }
      }
    } finally {
      this.#liveDrain = undefined;
      if (this.#liveQueue.length > 0) {
        this.#liveDrain = this.#drainLiveQueue();
      } else {
        this.#reportedOverflow.clear();
        this.#reportedLoss.clear();
      }
    }
  }

  async #waitForLiveDrain(): Promise<void> {
    while (this.#liveDrain !== undefined) await this.#liveDrain;
  }

  async #prepareConfiguredChannels(): Promise<void> {
    const preparations: Promise<void>[] = [];
    for (const subscription of this.#subscriptions) {
      if (subscription.definition.kind === "channel") {
        for (const channelId of subscription.definition.channels) {
          preparations.push(this.#prepareChannel({ subscription, channelId }));
        }
        continue;
      }

      const conversations = await this.#ingestion!.conversations(
        this.id,
        subscription.definition.id,
      );
      for (const [channelId, userId] of conversations) {
        preparations.push(this.#prepareChannel({ subscription, channelId, userId }));
      }
      for (const userId of subscription.definition.from ?? []) {
        preparations.push(this.#prepareDirectMessage(subscription, userId));
      }
    }
    await Promise.all(preparations);
  }

  async #prepareDirectMessage(subscription: ActiveSubscription, userId: string): Promise<void> {
    try {
      const channelId = await this.#recoverySlots.run(
        async () =>
          await this.#retry(async () => await this.#transport!.resolveDirectMessageChannel(userId)),
      );
      await this.#ingestion!.discoverConversation(
        this.id,
        subscription.definition.id,
        channelId,
        userId,
      );
      await this.#prepareChannel({ subscription, channelId, userId });
    } catch (error) {
      this.#channelError(subscription.definition.id, undefined, error);
    }
  }

  async #prepareChannel(channel: TrackedChannel): Promise<void> {
    const key = trackedKey(channel.subscription.definition.id, channel.channelId);
    if (this.#prepared.has(key)) return;
    const tracked = this.#tracked.get(key) ?? channel;
    this.#tracked.set(key, tracked);
    this.#prepared.add(key);
    if (!tracked.subscription.definition.catchUp) return;
    try {
      await this.#recoverySlots.run(async () => {
        await this.#ensureInitialized(tracked);
        await this.#reconcile(tracked);
      });
    } catch (error) {
      this.#channelError(tracked.subscription.definition.id, tracked.channelId, error);
      this.#requestRecovery(tracked);
    }
  }

  async #importLive(message: DiscordRawMessage): Promise<void> {
    if (!isImportable(message)) return;
    for (const subscription of this.#subscriptions) {
      if (!matches(subscription.definition, message)) continue;
      let channel = this.#tracked.get(trackedKey(subscription.definition.id, message.channelId));
      let discovered = false;
      try {
        if (subscription.definition.kind === "dm") {
          if (channel === undefined) {
            channel = this.#trackDirectMessage(subscription, message);
            discovered = channel !== undefined;
          }
          if (channel !== undefined) {
            await this.#persistConversation(channel);
            if (discovered && subscription.definition.catchUp) {
              const initial =
                subscription.definition.startFrom === "now"
                  ? { ...boundaryOf(message), includeMessage: true }
                  : { timestamp: subscription.definition.startFrom };
              await this.#ingestion!.initialize(
                this.id,
                subscription.definition.id,
                message.channelId,
                initial,
              );
            }
          }
        }
        await this.#import(subscription, message);
        if (
          discovered &&
          channel !== undefined &&
          subscription.definition.catchUp &&
          subscription.definition.startFrom !== "now"
        ) {
          this.#requestRecovery(channel, false, true);
        }
      } catch (error) {
        this.#channelError(subscription.definition.id, message.channelId, error);
        if (subscription.definition.catchUp && channel !== undefined) {
          this.#requestRecovery(channel);
        } else if (channel !== undefined || subscription.definition.kind !== "dm") {
          this.#reportMissedDelivery(subscription.definition.id, message.channelId);
        }
      }
    }
  }

  #trackDirectMessage(
    subscription: ActiveSubscription,
    message: DiscordRawMessage,
  ): TrackedChannel | undefined {
    const key = trackedKey(subscription.definition.id, message.channelId);
    const existing = this.#tracked.get(key);
    if (existing !== undefined) return existing;
    if (this.#dynamicDmKeys.size >= this.#dmDiscoveryLimit) {
      if (!this.#dmDiscoveryOverflowReported) {
        this.#dmDiscoveryOverflowReported = true;
        this.#diagnostic(
          "channel-error",
          `The DM discovery limit of ${this.#dmDiscoveryLimit} conversations was reached. New conversations cannot be recovered from history.`,
          subscription.definition.id,
          message.channelId,
          "error",
        );
      }
      return undefined;
    }
    const channel = {
      subscription,
      channelId: message.channelId,
      userId: message.authorId,
      discoveryBoundary: { ...boundaryOf(message), includeMessage: true },
    };
    this.#tracked.set(key, channel);
    this.#dynamicDmKeys.add(key);
    return channel;
  }

  async #persistConversation(channel: TrackedChannel): Promise<void> {
    if (channel.subscription.definition.kind !== "dm" || channel.userId === undefined) return;
    await this.#ingestion!.discoverConversation(
      this.id,
      channel.subscription.definition.id,
      channel.channelId,
      channel.userId,
    );
  }

  #handleOverflow(message: DiscordRawMessage): void {
    if (!isImportable(message)) return;
    for (const subscription of this.#subscriptions) {
      if (!matches(subscription.definition, message)) continue;
      let channel = this.#tracked.get(trackedKey(subscription.definition.id, message.channelId));
      if (channel === undefined && subscription.definition.kind === "dm") {
        channel = this.#trackDirectMessage(subscription, message);
      } else if (channel === undefined) {
        channel = {
          subscription,
          channelId: message.channelId,
          discoveryBoundary: { ...boundaryOf(message), includeMessage: true },
        };
        this.#tracked.set(trackedKey(subscription.definition.id, message.channelId), channel);
      }
      if (subscription.definition.catchUp && channel !== undefined) {
        const key = trackedKey(subscription.definition.id, message.channelId);
        if (!this.#reportedOverflow.has(key)) {
          this.#reportedOverflow.add(key);
          this.#diagnostic(
            "channel-error",
            "The ingestion buffer is full. Discord history recovery was scheduled.",
            subscription.definition.id,
            message.channelId,
            "error",
          );
        }
        this.#requestRecovery(channel);
      } else if (channel !== undefined || subscription.definition.kind !== "dm") {
        this.#reportMissedDelivery(subscription.definition.id, message.channelId);
      }
    }
  }

  #reportMissedDelivery(subscriptionId: string, channelId: string): void {
    const key = trackedKey(subscriptionId, channelId);
    if (this.#reportedLoss.has(key)) return;
    this.#reportedLoss.add(key);
    this.#diagnostic(
      "channel-error",
      "A live Discord delivery could not be retained. This subscription has no history recovery for the message.",
      subscriptionId,
      channelId,
      "error",
    );
  }

  async #import(subscription: ActiveSubscription, message: DiscordRawMessage): Promise<void> {
    await this.#ingestion!.importOnce(
      this.id,
      subscription.definition.id,
      message.channelId,
      message.messageId,
      subscription.trigger,
      { ...message, connectionId: this.id },
    );
  }

  #requestAllRecoveries(reset: boolean): void {
    for (const channel of this.#tracked.values()) {
      if (channel.subscription.definition.catchUp) this.#requestRecovery(channel, reset, true);
    }
  }

  #requestRecovery(channel: TrackedChannel, reset = false, immediate = false): void {
    if (this.#stopping) return;
    const key = trackedKey(channel.subscription.definition.id, channel.channelId);
    let state = this.#recoveries.get(key);
    if (state === undefined) {
      state = { channel, attempts: 0, rerun: false };
      this.#recoveries.set(key, state);
    } else if (reset) {
      state.attempts = 0;
    }
    if (state.running !== undefined) {
      state.rerun = true;
      return;
    }
    if (state.timer !== undefined || !this.#accepting) return;
    this.#scheduleRecovery(key, state, immediate);
  }

  #scheduleRecovery(key: string, state: RecoveryState, immediate = false): void {
    if (this.#stopping || state.timer !== undefined || state.running !== undefined) return;
    if (state.attempts >= RECOVERY_ATTEMPTS) return;
    const wait = immediate ? 0 : RECOVERY_BACKOFF_MS * 2 ** state.attempts;
    state.timer = setTimeout(() => {
      state.timer = undefined;
      if (this.#stopping) return;
      const run = this.#runRecovery(key, state);
      state.running = run;
      this.#recoveryRuns.add(run);
      void run.finally(() => this.#recoveryRuns.delete(run));
    }, wait);
  }

  async #runRecovery(key: string, state: RecoveryState): Promise<void> {
    state.attempts++;
    let succeeded = false;
    try {
      await this.#recoverySlots.run(async () => {
        if (!this.#stopping) await this.#reconcile(state.channel);
      });
      succeeded = true;
    } catch (error) {
      this.#channelError(state.channel.subscription.definition.id, state.channel.channelId, error);
    } finally {
      state.running = undefined;
    }

    if (this.#stopping) return;
    if (succeeded) {
      if (state.rerun) {
        state.rerun = false;
        state.attempts = 0;
        this.#scheduleRecovery(key, state, true);
      } else {
        this.#recoveries.delete(key);
      }
      return;
    }
    if (state.attempts < RECOVERY_ATTEMPTS) {
      this.#scheduleRecovery(key, state);
    } else {
      this.#diagnostic(
        "channel-error",
        `Discord history recovery paused after ${RECOVERY_ATTEMPTS} failed attempts. A reconnect or restart will try again.`,
        state.channel.subscription.definition.id,
        state.channel.channelId,
        "error",
      );
    }
  }

  #startPendingRecoveries(): void {
    for (const [key, state] of this.#recoveries) this.#scheduleRecovery(key, state);
  }

  #cancelRecoveryTimers(): void {
    for (const state of this.#recoveries.values()) {
      if (state.timer !== undefined) clearTimeout(state.timer);
      state.timer = undefined;
    }
  }

  #clearRecoveries(): void {
    this.#cancelRecoveryTimers();
    this.#recoveries.clear();
  }

  async #reconcile(channel: TrackedChannel): Promise<void> {
    const definition = channel.subscription.definition;
    this.#diagnostic("catching-up", "Scanning Discord history.", definition.id, channel.channelId);
    await this.#persistConversation(channel);
    await this.#ensureInitialized(channel);
    await this.#retry(async () => await this.#transport!.assertHistoryReadable(channel.channelId));
    const position = await this.#ingestion!.position(this.id, definition.id, channel.channelId);
    const lower = position.checkpoint ?? position.initialized;
    if (lower === undefined) throw new Error("Connector channel was not initialized.");
    const upper = await this.#retry(
      async () => await this.#transport!.currentBoundary(channel.channelId),
    );

    let before: string | undefined;
    while (!this.#stopping) {
      const page = await this.#retry(
        async () => await this.#transport!.fetchMessages(channel.channelId, before),
      );
      if (page.length === 0) break;
      page.sort(compareNewestFirst);
      for (const message of page) {
        if (!isAfter(message, lower) || !isAtOrBefore(message, upper)) continue;
        if (isImportable(message) && matches(definition, message)) {
          await this.#import(channel.subscription, message);
        }
      }
      const oldest = page[page.length - 1]!;
      if (!isAfter(oldest, lower) || page.length < HISTORY_PAGE_SIZE) break;
      before = oldest.messageId;
    }
    if (this.#stopping) return;
    await this.#ingestion!.advanceCheckpoint(this.id, definition.id, channel.channelId, upper);
  }

  async #ensureInitialized(channel: TrackedChannel): Promise<void> {
    const definition = channel.subscription.definition;
    const position = await this.#ingestion!.position(this.id, definition.id, channel.channelId);
    if (position.initialized !== undefined) return;
    const boundary =
      definition.startFrom === "now"
        ? (channel.discoveryBoundary ??
          (await this.#retry(
            async () => await this.#transport!.currentBoundary(channel.channelId),
          )))
        : { timestamp: definition.startFrom };
    await this.#ingestion!.initialize(this.id, definition.id, channel.channelId, boundary);
  }

  async #retry<T>(operation: () => Promise<T>): Promise<T> {
    let last: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await operation();
      } catch (error) {
        if (isPermissionError(error)) throw error;
        last = error;
        if (attempt < 2) await delay(250 * 2 ** attempt);
      }
    }
    throw last;
  }

  #channelError(
    subscriptionId: string | undefined,
    channelId: string | undefined,
    error: unknown,
  ): void {
    this.#diagnostic("channel-error", reason(error), subscriptionId, channelId, "error");
  }

  #diagnostic(
    status: ConnectorDiagnostic["status"],
    message: string,
    subscriptionId?: string,
    channelId?: string,
    level: ConnectorDiagnostic["level"] = "info",
  ): void {
    this.#context?.diagnostic({
      level,
      connectorId: this.id,
      status,
      message,
      subscriptionId,
      channelId,
    });
  }
}

function requireId(value: string, label: string): string {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new TypeError(`Discord ${label} id cannot be empty.`);
  }
  return value;
}

function uniqueIds(values: readonly string[], label: string): string[] {
  if (!Array.isArray(values) || values.length === 0) {
    throw new TypeError(`Discord ${label} must contain at least one ID.`);
  }
  const ids = values.map((value) => {
    const id = requireId(value, label);
    if (!/^\d+$/.test(id)) throw new TypeError(`Discord ${label} accepts IDs, not names.`);
    return id;
  });
  if (new Set(ids).size !== ids.length)
    throw new TypeError(`Discord ${label} contains a duplicate ID.`);
  return ids.sort();
}

function optionalIds(values: readonly string[] | undefined, label: string): string[] | undefined {
  if (values === undefined) return undefined;
  return uniqueIds(values, label);
}

function startFrom(value: "now" | string | undefined): "now" | string {
  if (value === undefined || value === "now") return "now";
  const parsed = z.string().datetime({ offset: true }).safeParse(value);
  if (!parsed.success) {
    throw new TypeError('Discord startFrom must be "now" or an ISO date string.');
  }
  return new Date(parsed.data).toISOString();
}

function validateContent(content: string): void {
  if (typeof content !== "string" || content.length < 1 || content.length > DISCORD_TEXT_LIMIT) {
    throw new RangeError(
      `Discord message content must contain 1 to ${DISCORD_TEXT_LIMIT} characters.`,
    );
  }
}

function trackedKey(subscriptionId: string, channelId: string): string {
  return `${subscriptionId}\0${channelId}`;
}

function isImportable(message: DiscordRawMessage): boolean {
  return (
    !message.authorIsBot &&
    message.webhookId === undefined &&
    (message.messageType === undefined || message.messageType === 0 || message.messageType === 19)
  );
}

function matches(definition: NormalizedSubscription, message: DiscordRawMessage): boolean {
  if (definition.kind === "channel") {
    if (message.isDirectMessage || !definition.channels.includes(message.channelId)) return false;
  } else if (!message.isDirectMessage) {
    return false;
  }
  return definition.from === undefined || definition.from.includes(message.authorId);
}

function boundaryOf(message: DiscordRawMessage): ConnectorBoundary {
  return { messageId: message.messageId, timestamp: message.timestamp };
}

function isAfter(message: DiscordRawMessage, boundary: ConnectorBoundary): boolean {
  const time = Date.parse(message.timestamp) - Date.parse(boundary.timestamp);
  if (time !== 0) return time > 0;
  if (boundary.messageId === undefined) return true;
  const order = compareSnowflakes(message.messageId, boundary.messageId);
  return order > 0 || (boundary.includeMessage === true && order === 0);
}

function isAtOrBefore(message: DiscordRawMessage, boundary: ConnectorBoundary): boolean {
  const time = Date.parse(message.timestamp) - Date.parse(boundary.timestamp);
  if (time !== 0) return time < 0;
  return (
    boundary.messageId === undefined ||
    compareSnowflakes(message.messageId, boundary.messageId) <= 0
  );
}

function compareNewestFirst(a: DiscordRawMessage, b: DiscordRawMessage): number {
  const time = Date.parse(b.timestamp) - Date.parse(a.timestamp);
  return time || compareSnowflakes(b.messageId, a.messageId);
}

function compareSnowflakes(a: string, b: string): number {
  try {
    const left = BigInt(a);
    const right = BigInt(b);
    return left < right ? -1 : left > right ? 1 : 0;
  } catch {
    return a.localeCompare(b);
  }
}

function isPermissionError(error: unknown): boolean {
  const code = (error as { code?: unknown } | undefined)?.code;
  return (
    code === 50_001 || code === 50_013 || code === "MissingAccess" || code === "MissingPermissions"
  );
}

function reason(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function delay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function positiveLimit(value: number, label: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new RangeError(`Discord ${label} must be a positive integer.`);
  }
  return value;
}

function snowflakeTimestamp(id: string): string {
  return new Date(Number(BigInt(id) >> 22n) + DISCORD_EPOCH_MS).toISOString();
}

class Semaphore {
  #free: number;
  readonly #waiting: (() => void)[] = [];

  constructor(limit: number) {
    this.#free = limit;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    if (this.#free > 0) this.#free--;
    else await new Promise<void>((resolve) => this.#waiting.push(resolve));
    try {
      return await task();
    } finally {
      const next = this.#waiting.shift();
      if (next === undefined) this.#free++;
      else next();
    }
  }
}

export interface DiscordJsModule {
  Client: new (options: unknown) => DiscordJsClient;
  Events: { ClientReady: string };
  GatewayIntentBits: Record<string, number>;
  Partials: Record<string, number>;
  PermissionsBitField: { Flags: Record<string, bigint> };
}

interface DiscordJsClient {
  user?: unknown;
  channels: { fetch(id: string): Promise<unknown> };
  users: { fetch(id: string): Promise<unknown> };
  on(event: string, listener: (...args: unknown[]) => void): this;
  once(event: string, listener: (...args: unknown[]) => void): this;
  off(event: string, listener: (...args: unknown[]) => void): this;
  login(token: string): Promise<string>;
  destroy(): Promise<void>;
}

export class DiscordJsTransport implements DiscordTransport {
  readonly #loadModule: () => Promise<DiscordJsModule>;
  #client?: DiscordJsClient;
  #module?: DiscordJsModule;

  constructor(loadModule: () => Promise<DiscordJsModule> = loadDiscordJs) {
    this.#loadModule = loadModule;
  }

  async connect(options: DiscordTransportConnectOptions): Promise<void> {
    const discord = await this.#loadModule();
    this.#module = discord;
    const intents = [discord.GatewayIntentBits.Guilds!];
    if (options.guildMessages) {
      intents.push(
        discord.GatewayIntentBits.GuildMessages!,
        discord.GatewayIntentBits.MessageContent!,
      );
    }
    if (options.directMessages) intents.push(discord.GatewayIntentBits.DirectMessages!);
    const partials = options.directMessages ? [discord.Partials.Channel!] : [];
    const client = new discord.Client({ intents, partials });
    this.#client = client;
    let initiallyReady = false;
    client.on("messageCreate", (message) => options.onMessage(toRawMessage(message)));
    client.on("shardResume", () => options.onReconnect());
    client.on("shardReady", () => {
      if (initiallyReady) options.onReconnect();
    });
    client.on("shardError", (error) => options.onGatewayError(error));
    client.on("shardDisconnect", (event) => {
      const code = (event as { code?: unknown } | undefined)?.code;
      options.onGatewayError(
        new Error(`Discord gateway closed with code ${String(code)} and will not reconnect.`),
      );
    });

    const readyEvent = discord.Events.ClientReady;
    await new Promise<void>((resolve, reject) => {
      const ready = () => {
        client.off("error", failed);
        initiallyReady = true;
        resolve();
      };
      const failed = (error: unknown) => {
        client.off(readyEvent, ready);
        reject(error);
      };
      client.once(readyEvent, ready);
      client.once("error", failed);
      void client.login(options.token).catch(failed);
    });
  }

  async stop(): Promise<void> {
    const client = this.#client;
    this.#client = undefined;
    await client?.destroy();
  }

  async currentBoundary(channelId: string): Promise<ConnectorBoundary> {
    const channel = await this.#textChannel(channelId);
    const messages = await fetchCollection(channel, { limit: 1 });
    const first = messages[0];
    return first === undefined
      ? { timestamp: snowflakeTimestamp(String((channel as Record<string, unknown>)["id"])) }
      : boundaryOf(toRawMessage(first));
  }

  async assertHistoryReadable(channelId: string): Promise<void> {
    const channel = await this.#textChannel(channelId);
    const record = channel as Record<string, unknown>;
    if (typeof record["permissionsFor"] !== "function") return;
    const permissions = (
      record["permissionsFor"] as (
        this: unknown,
        user: unknown,
      ) => { has(flags: bigint[]): boolean } | null
    ).call(channel, this.#client!.user);
    const flags = this.#module!.PermissionsBitField.Flags;
    if (permissions === null || !permissions.has([flags.ViewChannel!, flags.ReadMessageHistory!])) {
      const error = new Error(
        `Discord channel "${channelId}" is missing View Channel or Read Message History permission.`,
      ) as Error & { code: number };
      error.code = 50_013;
      throw error;
    }
  }

  async fetchMessages(channelId: string, before?: string): Promise<DiscordRawMessage[]> {
    const channel = await this.#textChannel(channelId);
    const query: { limit: number; before?: string } = { limit: HISTORY_PAGE_SIZE };
    if (before !== undefined) query.before = before;
    return (await fetchCollection(channel, query)).map(toRawMessage);
  }

  async resolveDirectMessageChannel(userId: string): Promise<string> {
    const user = (await this.#client!.users.fetch(userId)) as Record<string, unknown>;
    if (typeof user["createDM"] !== "function")
      throw new Error(`Discord user "${userId}" cannot receive DMs.`);
    const channel = (await (user["createDM"] as (this: unknown) => Promise<unknown>).call(
      user,
    )) as Record<string, unknown>;
    return String(channel["id"]);
  }

  async send(channelId: string, content: string): Promise<string> {
    const channel = await this.#textChannel(channelId);
    const sent = await sendToChannel(channel, {
      content,
      allowedMentions: { parse: [], repliedUser: false },
    });
    return String((sent as Record<string, unknown>)["id"]);
  }

  async reply(channelId: string, messageId: string, content: string): Promise<string> {
    const channel = await this.#textChannel(channelId);
    const sent = await sendToChannel(channel, {
      content,
      reply: { messageReference: messageId, failIfNotExists: true },
      allowedMentions: { parse: [], repliedUser: false },
    });
    return String((sent as Record<string, unknown>)["id"]);
  }

  async #textChannel(channelId: string): Promise<unknown> {
    if (this.#client === undefined) throw new Error("Discord client is not connected.");
    const channel = await this.#client.channels.fetch(channelId);
    const record = channel as Record<string, unknown> | null;
    if (
      record === null ||
      typeof record["isTextBased"] !== "function" ||
      !(record["isTextBased"] as (this: unknown) => boolean).call(channel)
    ) {
      throw new Error(`Discord channel "${channelId}" is not a text channel.`);
    }
    return channel;
  }
}

async function loadDiscordJs(): Promise<DiscordJsModule> {
  const dynamicImport = Function("specifier", "return import(specifier)") as (
    specifier: string,
  ) => Promise<unknown>;
  try {
    return (await dynamicImport("discord.js")) as DiscordJsModule;
  } catch (cause) {
    throw new Error(
      "The Discord connector needs discord.js. Install it in the app with `pnpm add discord.js` or `npm install discord.js`.",
      { cause },
    );
  }
}

async function fetchCollection(channel: unknown, query: unknown): Promise<unknown[]> {
  const messages = (channel as Record<string, unknown>)["messages"] as Record<string, unknown>;
  if (typeof messages?.["fetch"] !== "function")
    throw new Error("Discord channel has no message history.");
  const collection = await (
    messages["fetch"] as (this: unknown, query: unknown) => Promise<unknown>
  ).call(messages, query);
  return [...(collection as { values(): IterableIterator<unknown> }).values()];
}

async function sendToChannel(channel: unknown, body: unknown): Promise<unknown> {
  const send = (channel as Record<string, unknown>)["send"];
  if (typeof send !== "function") throw new Error("Discord channel cannot send messages.");
  return await (send as (this: unknown, body: unknown) => Promise<unknown>).call(channel, body);
}

function toRawMessage(value: unknown): DiscordRawMessage {
  const message = value as Record<string, unknown>;
  const author = message["author"] as Record<string, unknown>;
  const member = message["member"] as Record<string, unknown> | null | undefined;
  const reference = message["reference"] as Record<string, unknown> | null | undefined;
  const attachments = message["attachments"] as { values(): IterableIterator<unknown> } | undefined;
  return {
    messageId: String(message["id"]),
    channelId: String(message["channelId"]),
    guildId: message["guildId"] == null ? undefined : String(message["guildId"]),
    authorId: String(author["id"]),
    author: {
      id: String(author["id"]),
      username: String(author["username"]),
      globalName: optionalString(author["globalName"]),
      displayName: optionalString(member?.["displayName"]),
      avatarUrl:
        typeof author["displayAvatarURL"] === "function"
          ? optionalString((author["displayAvatarURL"] as (this: unknown) => unknown).call(author))
          : undefined,
    },
    content: String(message["content"] ?? ""),
    timestamp: new Date(Number(message["createdTimestamp"])).toISOString(),
    url: String(message["url"] ?? ""),
    replyTo:
      reference?.["messageId"] == null
        ? undefined
        : {
            messageId: String(reference["messageId"]),
            channelId: String(reference["channelId"] ?? message["channelId"]),
            guildId: reference["guildId"] == null ? undefined : String(reference["guildId"]),
          },
    attachments:
      attachments === undefined
        ? []
        : [...attachments.values()].map((entry) => {
            const attachment = entry as Record<string, unknown>;
            return {
              id: String(attachment["id"]),
              name: String(attachment["name"]),
              size: Number(attachment["size"]),
              url: String(attachment["url"]),
              contentType: optionalString(attachment["contentType"]),
              width: optionalNumber(attachment["width"]),
              height: optionalNumber(attachment["height"]),
            };
          }),
    isDirectMessage: message["guildId"] == null,
    authorIsBot: author["bot"] === true,
    webhookId: optionalString(message["webhookId"]),
    messageType: optionalNumber(message["type"]),
  };
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function optionalNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}
