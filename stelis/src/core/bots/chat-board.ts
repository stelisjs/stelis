import type { Envelope } from "../events/event.js";
import type { EventLog } from "../events/event-log.js";
import type { WarningHook } from "../runs/run-fold.js";
import {
  CHANNEL_EVENT_TYPES,
  CHAT_EVENT_TYPES,
  ChannelMessageReceived,
  ChatMessageReceived,
  ChatMessageSent,
  ChatOpened,
} from "../system/stelis-events.js";
import type { ChatMessage } from "./bot.js";
import { foldChannel, type ChannelMap, type ChannelState } from "./channel.js";
import { reason } from "../../shared/reason.js";

export interface ChatState {
  chatId: string;
  bot: string;
  channelId?: string;
  openedAt: Date;
  openedPosition: number;
  messages: readonly ChatMessage[];
}

export type ChatMap = ReadonlyMap<string, ChatState>;

const noop: WarningHook = () => {};

export function foldChat(state: ChatMap, event: Envelope, warn: WarningHook = noop): ChatMap {
  if (ChatOpened.is(event)) {
    const { chatId, bot, channelId } = event.payload;
    if (state.has(chatId)) {
      warn(`Ignoring ${event.type} for already-open chat "${chatId}".`);
      return state;
    }
    return replace(state, {
      chatId,
      bot,
      ...(channelId === undefined ? {} : { channelId }),
      openedAt: event.timestamp,
      openedPosition: event.position,
      messages: [],
    });
  }

  if (ChatMessageReceived.is(event)) {
    const { chatId, messageId, content, attachments } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        from: "user",
        content,
        ...(attachments ? { attachments } : {}),
        at: event.timestamp.toISOString(),
      },
      warn,
    );
  }

  if (ChannelMessageReceived.is(event)) {
    const { chatIds, messageId, content, attachments } = event.payload;
    const at = event.timestamp.toISOString();
    return chatIds.reduce(
      (next, chatId) =>
        appendMessage(
          next,
          event,
          { messageId, chatId, from: "user", content, ...(attachments ? { attachments } : {}), at },
          warn,
        ),
      state,
    );
  }

  if (ChatMessageSent.is(event)) {
    const { chatId, messageId, content, attachments } = event.payload;
    return appendMessage(
      state,
      event,
      {
        messageId,
        chatId,
        from: "bot",
        content,
        ...(event.payload.notice ? { notice: event.payload.notice } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId ? { runId: event.runId } : {}),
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

const BOARD_EVENT_TYPES = [...CHAT_EVENT_TYPES, ...CHANNEL_EVENT_TYPES];

export interface ChatBoardOptions {
  log: EventLog;
  warn?: WarningHook;
}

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
  #channels: ChannelMap = new Map();
  #position = 0;
  #live = false;
  #controller: AbortController | undefined;
  readonly #listeners = new Set<ChatEventListener>();
  readonly #eventIdByMessageId = new Map<string, string>();

  constructor(options: ChatBoardOptions) {
    this.#log = options.log;
    this.#warn = options.warn ?? noop;
  }

  async start(signal?: AbortSignal): Promise<void> {
    if (this.#controller) {
      throw new Error("ChatBoard is already started.");
    }
    const controller = new AbortController();
    this.#controller = controller;
    if (signal) {
      if (signal.aborted) {
        controller.abort();
      } else {
        signal.addEventListener("abort", () => controller.abort(), { once: true });
      }
    }

    for await (const event of this.#log.read({ types: BOARD_EVENT_TYPES })) {
      controller.signal.throwIfAborted();
      this.#apply(event);
    }
    controller.signal.throwIfAborted();
    this.#live = true;

    void this.#follow(controller.signal).catch((err: unknown) => {
      this.#warn(`ChatBoard live tail stopped: ${reason(err)}`);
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
    this.#chats = foldChat(this.#chats, event, this.#warn);
    this.#channels = foldChannel(this.#channels, event, this.#chats, this.#warn);
    if (
      ChatMessageReceived.is(event) ||
      ChatMessageSent.is(event) ||
      ChannelMessageReceived.is(event)
    ) {
      this.#eventIdByMessageId.set(event.payload.messageId, event.id);
    }
    if (!this.#live) {
      return;
    }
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

  all(): ChatState[] {
    return [...this.#chats.values()].sort((a, b) => a.openedPosition - b.openedPosition);
  }

  forBot(bot: string): ChatState[] {
    return this.all().filter((chat) => chat.bot === bot);
  }

  channel(channelId: string): ChannelState | undefined {
    return this.#channels.get(channelId);
  }

  channels(): ChannelState[] {
    return [...this.#channels.values()].sort((a, b) => a.createdPosition - b.createdPosition);
  }

  channelChat(channelId: string, bot: string): ChatState | undefined {
    return this.forBot(bot).findLast((chat) => chat.channelId === channelId);
  }

  eventIdOf(messageId: string): string | undefined {
    return this.#eventIdByMessageId.get(messageId);
  }

  messagesAfter(chatId: string, after?: string, from?: ChatMessage["from"]): ChatMessage[] {
    const chat = this.#chats.get(chatId);
    if (chat === undefined) {
      return [];
    }
    const index = after === undefined ? -1 : chat.messages.findIndex((m) => m.messageId === after);
    const later = chat.messages.slice(index + 1);
    return from === undefined ? later : later.filter((message) => message.from === from);
  }
}
