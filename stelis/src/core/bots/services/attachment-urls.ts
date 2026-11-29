import type { BotChannelMessage, ChannelMessage } from "../definitions/bot.js";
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

  url(channelId: string, attachmentId: string): string {
    return `${this.#baseUrl}/api/channels/${encodeURIComponent(channelId)}/attachments/${attachmentId}`;
  }

  forBot(message: ChannelMessage): BotChannelMessage {
    const { attachments, ...rest } = message;
    return attachments === undefined
      ? rest
      : {
          ...rest,
          attachments: attachments.map((file) => ({
            ...file,
            path: this.#store.path(file.attachmentId),
            url: this.url(message.channelId, file.attachmentId),
          })),
        };
  }
}
