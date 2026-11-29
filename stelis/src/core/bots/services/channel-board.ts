import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import type { WarningHook } from "../../runs/projections/run-fold.js";
import {
  CHANNEL_EVENT_TYPES,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  RunStarted,
} from "../../system/events/stelis-events.js";
import type { ChannelMessage } from "../definitions/bot.js";
import {
  conversation,
  foldChannel,
  type ChannelMap,
  type ChannelState,
} from "../projections/channel-fold.js";
import {
  foldBotSessions,
  type BotSessionEntry,
  type BotSessionMap,
} from "../projections/bot-sessions.js";
import { reason } from "../../../shared/reason.js";

const noop: WarningHook = () => {};

const BOARD_EVENT_TYPES = [...CHANNEL_EVENT_TYPES, RunStarted.name];

export interface ChannelBoardOptions {
  log: EventLog;
  warn?: WarningHook;
}

export type ChannelEventListener = (event: Envelope) => void;

/**
 * The live channel board. `start` resolves once history is folded; the live tail
 * keeps folding in the background, and listeners hear each live event after it
 * has been folded, so a listener reading the board sees the message it is told
 * about.
 */
export class ChannelBoard {
  readonly #log: EventLog;
  readonly #warn: WarningHook;
  #channels: ChannelMap = new Map();
  #sessions: BotSessionMap = new Map();
  #position = 0;
  #live = false;
  #controller: AbortController | undefined;
  readonly #listeners = new Set<ChannelEventListener>();
  readonly #messages = new Map<
    string,
    { eventId: string; channelId: string }
  >();

  constructor(options: ChannelBoardOptions) {
    this.#log = options.log;
    this.#warn = options.warn ?? noop;
  }

  async start(signal?: AbortSignal): Promise<void> {
    if (this.#controller) {
      throw new Error("ChannelBoard is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
      }
    }

    for await (const event of this.#log.read({ types: BOARD_EVENT_TYPES })) {
      controller.signal.throwIfAborted();
      this.#apply(event);
    }
    controller.signal.throwIfAborted();
    this.#live = true;

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`ChannelBoard live tail stopped: ${reason(err)}`);
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: BOARD_EVENT_TYPES,
      fromPosition: this.#position,
      signal,
    });
    for await (const event of events) {
      this.#apply(event);
    }
  }

  stop(): void {
    this.#controller?.abort();
    this.#controller = undefined;
    this.#live = false;
  }

  #apply(event: Envelope): void {
    if (event.position <= this.#position) {
      return;
    }
    this.#position = event.position;
    this.#channels = foldChannel(this.#channels, event, this.#warn);
    this.#sessions = foldBotSessions(this.#sessions, event);
    if (
      ChannelMessageReceived.is(event) ||
      ChannelMessageSent.is(event) ||
      ChannelSystemMessagePosted.is(event)
    ) {
      this.#messages.set(event.payload.messageId, {
        eventId: event.id,
        channelId: event.payload.channelId,
      });
    }
    if (!this.#live) {
      return;
    }
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (err) {
        this.#warn(`ChannelBoard listener threw: ${reason(err)}`);
      }
    }
  }

  onEvent(listener: ChannelEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get(channelId: string): ChannelState | undefined {
    return this.#channels.get(channelId);
  }

  all(): ChannelState[] {
    return [...this.#channels.values()].sort(
      (a, b) => a.openedPosition - b.openedPosition,
    );
  }

  forBot(bot: string): ChannelState[] {
    return this.all().filter((channel) =>
      channel.bots.some((subscription) => subscription.bot === bot),
    );
  }

  eventIdOf(messageId: string): string | undefined {
    return this.#messages.get(messageId)?.eventId;
  }

  message(messageId: string): ChannelMessage | undefined {
    const channelId = this.#messages.get(messageId)?.channelId;
    return channelId === undefined
      ? undefined
      : this.#channels
          .get(channelId)
          ?.messages.find((message) => message.messageId === messageId);
  }

  /** The bot's session entry for the thread, or the channel's top-level messages. */
  session(
    bot: string,
    channelId: string,
    threadId?: string,
  ): BotSessionEntry | undefined {
    return this.#sessions.get(threadId ?? channelId)?.get(bot);
  }

  messagesAfter(
    channelId: string,
    {
      after,
      authorId,
      threadId,
    }: { after?: string; authorId?: string; threadId?: string } = {},
  ): ChannelMessage[] {
    const channel = this.#channels.get(channelId);
    if (channel === undefined) {
      return [];
    }
    const messages = conversation(channel.messages, threadId);
    const index =
      after === undefined
        ? -1
        : messages.findIndex((m) => m.messageId === after);
    const later = messages.slice(index + 1);
    return authorId === undefined
      ? later
      : later.filter((message) => message.authorId === authorId);
  }
}
