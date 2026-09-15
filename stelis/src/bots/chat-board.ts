// Chats as a fold over the chat events: the pure fold, and the live board that
// replays it at boot and keeps it current from the log's tail, the way the task
// board does for runs.

import type { Envelope } from "../event-store/event.js";
import type { EventLog } from "../event-store/event-log.js";
import type { WarningHook } from "../tasks/task-fold.js";
import {
  CHAT_EVENT_TYPES,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
  type ChatChannel,
} from "../stelisEvents.js";
import type { ChatMessage } from "./bot.js";

export interface ChatState {
  chatId: string;
  bot: string;
  channel: ChatChannel;
  openedAt: Date;
  // Global log position of the open, the listing order.
  openedPosition: number;
  messages: readonly ChatMessage[];
}

export type ChatMap = ReadonlyMap<string, ChatState>;

const noop: WarningHook = () => {};

// Applies one chat event, returning the next map. Pure and total: an event for
// an unknown chat is ignored with a warning, and anything else passes through.
export function foldChat(state: ChatMap, event: Envelope, warn: WarningHook = noop): ChatMap {
  if (ChatOpened.is(event)) {
    const { chatId, bot, channel } = event.payload;
    if (state.has(chatId)) {
      warn(`Ignoring ${event.type} for already-open chat "${chatId}".`);
      return state;
    }
    return replace(state, {
      chatId,
      bot,
      channel,
      openedAt: event.timestamp,
      openedPosition: event.position,
      messages: [],
    });
  }

  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, content, author } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        from: "user",
        content,
        ...(author === undefined ? {} : { author }),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, content } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        from: "bot",
        content,
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  return state;
}

function appendMessage(
  state: ChatMap,
  event: Envelope,
  message: ChatMessage,
  warn: WarningHook,
): ChatMap {
  const chat = state.get(message.chatId);
  if (chat === undefined) {
    warn(`Ignoring ${event.type} for unknown chat "${message.chatId}".`);
    return state;
  }
  return replace(state, { ...chat, messages: [...chat.messages, message] });
}

function replace(state: ChatMap, chat: ChatState): ChatMap {
  const next = new Map(state);
  next.set(chat.chatId, chat);
  return next;
}

export interface ChatBoardOptions {
  log: EventLog;
  warn?: WarningHook;
}

// A live chat event, once history is folded: what the session host and the
// Discord delivery react to. Nothing in history is re-run.
export type ChatEventListener = (event: Envelope) => void;

/**
 * The live chat board. `start` resolves once history is folded; the live tail
 * keeps folding in the background, and listeners hear each live event after it
 * has been folded, so a listener reading the board sees the message it is told
 * about.
 */
export class ChatBoard {
  readonly #log: EventLog;
  readonly #warn: WarningHook;
  #chats: ChatMap = new Map();
  #position = 0;
  #live = false;
  #controller: AbortController | undefined;
  readonly #listeners = new Set<ChatEventListener>();
  // Envelope id per message id, so an append can name a message as its cause.
  readonly #eventIds = new Map<string, string>();

  constructor(options: ChatBoardOptions) {
    this.#log = options.log;
    this.#warn = options.warn ?? noop;
  }

  // The highest position folded: where a follower of other event types starts
  // so it sees exactly the events this board has not yet seen either.
  get position(): number {
    return this.#position;
  }

  async start(signal?: AbortSignal): Promise<void> {
    if (this.#controller) throw new Error("ChatBoard is already started.");
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) controller.abort();
      else signal.addEventListener("abort", () => controller.abort(), { once: true });
    }

    for await (const event of this.#log.read({ types: [...CHAT_EVENT_TYPES] })) {
      this.#apply(event);
    }
    this.#live = true;

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`ChatBoard live tail stopped: ${reason(err)}`);
    });
  }

  async #follow(signal: AbortSignal): Promise<void> {
    const events = this.#log.readThenLive({
      types: [...CHAT_EVENT_TYPES],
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
    if (event.position <= this.#position) return;
    this.#position = event.position;
    this.#chats = foldChat(this.#chats, event, this.#warn);
    if (ChatMessageReceived.is(event) || ChatMessageSent.is(event)) {
      this.#eventIds.set(event.payload.messageId, event.id);
    }
    if (!this.#live) return;
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch (err) {
        this.#warn(`ChatBoard listener threw: ${reason(err)}`);
      }
    }
  }

  onEvent(listener: ChatEventListener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  get(chatId: string): ChatState | undefined {
    return this.#chats.get(chatId);
  }

  // Every chat in the order it was opened.
  all(): ChatState[] {
    return [...this.#chats.values()].sort((a, b) => a.openedPosition - b.openedPosition);
  }

  forBot(bot: string): ChatState[] {
    return this.all().filter((chat) => chat.bot === bot);
  }

  // The chat a Discord channel's messages belong to, if one is open there.
  forDiscordChannel(connectionId: string, channelId: string): ChatState | undefined {
    return this.all().find(
      (chat) =>
        chat.channel.kind === "discord" &&
        chat.channel.connectionId === connectionId &&
        chat.channel.channelId === channelId,
    );
  }

  // The envelope id a message was appended under, for causation.
  eventIdOf(messageId: string): string | undefined {
    return this.#eventIds.get(messageId);
  }

  // The messages after `after` (exclusive), from one side or both, oldest first.
  // An unknown `after` reads as the beginning: the caller's cursor is stale, and
  // replaying is the safe answer.
  messagesAfter(chatId: string, after?: string, from?: ChatMessage["from"]): ChatMessage[] {
    const chat = this.#chats.get(chatId);
    if (chat === undefined) return [];
    const index = after === undefined ? -1 : chat.messages.findIndex((m) => m.messageId === after);
    const later = chat.messages.slice(index + 1);
    return from === undefined ? later : later.filter((message) => message.from === from);
  }
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
