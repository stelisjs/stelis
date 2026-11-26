import type { Envelope } from "../../eventsourcing/definitions/event.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import type { WarningHook } from "../../runs/projections/run-fold.js";
import {
  CHAT_EVENT_TYPES,
  ChatMessageReceived,
  ChatMessageSent,
  ChatSystemMessagePosted,
} from "../../system/events/stelis-events.js";
import type { ChatMessage } from "../definitions/bot.js";
import {
  conversation,
  foldChat,
  type ChatMap,
  type ChatState,
} from "../projections/chat-fold.js";
import { reason } from "../../../shared/reason.js";

const noop: WarningHook = () => {};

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
        signal.addEventListener("abort", () => controller.abort(), {
          once: true,
        });
      }
    }

    for await (const event of this.#log.read({
      types: [...CHAT_EVENT_TYPES],
    })) {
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
    if (event.position <= this.#position) {
      return;
    }
    this.#position = event.position;
    this.#chats = foldChat(this.#chats, event, this.#warn);
    if (
      ChatMessageReceived.is(event) ||
      ChatMessageSent.is(event) ||
      ChatSystemMessagePosted.is(event)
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
    return [...this.#chats.values()].sort(
      (a, b) => a.openedPosition - b.openedPosition,
    );
  }

  forBot(bot: string): ChatState[] {
    return this.all().filter((chat) => chat.bot === bot);
  }

  eventIdOf(messageId: string): string | undefined {
    return this.#eventIdByMessageId.get(messageId);
  }

  messagesAfter(
    chatId: string,
    {
      after,
      from,
      threadId,
    }: { after?: string; from?: ChatMessage["from"]; threadId?: string } = {},
  ): ChatMessage[] {
    const chat = this.#chats.get(chatId);
    if (chat === undefined) {
      return [];
    }
    const messages = conversation(chat.messages, threadId);
    const index =
      after === undefined
        ? -1
        : messages.findIndex((m) => m.messageId === after);
    const later = messages.slice(index + 1);
    return from === undefined
      ? later
      : later.filter((message) => message.from === from);
  }
}
