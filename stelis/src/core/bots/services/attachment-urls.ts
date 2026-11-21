import type { BotChatMessage, ChatMessage } from "../definitions/bot.js";
import type { AttachmentStore } from "../ports/attachments.js";

export class AttachmentUrls {
  readonly #store: Pick<AttachmentStore, "path">;
  #baseUrl = "";

  constructor(store: Pick<AttachmentStore, "path">) {
    this.#store = store;
  }

  serveAt(baseUrl: string): void {
    this.#baseUrl = baseUrl;
  }

  url(chatId: string, attachmentId: string): string {
    return `${this.#baseUrl}/api/chats/${encodeURIComponent(chatId)}/attachments/${attachmentId}`;
  }

  forBot(message: ChatMessage): BotChatMessage {
    const { attachments, ...rest } = message;
    return attachments === undefined
      ? rest
      : {
          ...rest,
          attachments: attachments.map((file) => ({
            ...file,
            path: this.#store.path(file.attachmentId),
            url: this.url(message.chatId, file.attachmentId),
          })),
        };
  }
}
