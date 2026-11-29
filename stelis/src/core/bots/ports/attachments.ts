import type { Attachment } from "../definitions/attachment.js";
import type { ChannelMessage } from "../definitions/bot.js";

export interface AttachmentSource {
  filename?: string;
  mediaType?: string;
  open(signal?: AbortSignal): Promise<AsyncIterable<Uint8Array>>;
  retry?(error: unknown): Promise<boolean>;
}

export interface AttachmentStore {
  write(
    sources: AsyncIterable<AttachmentSource>,
    signal?: AbortSignal,
  ): Promise<Attachment[]>;
  remove(attachments: readonly Attachment[]): Promise<void>;
  sweep(
    channels: readonly { messages: readonly ChannelMessage[] }[],
  ): Promise<void>;
  path(attachmentId: string): string;
  fetch?(attachments: readonly Attachment[]): Promise<void>;
}

export interface AttachmentWriter {
  readonly maxFileSize: number;
  readonly maxFiles: number;
  write(
    sources: readonly AttachmentSource[],
    signal?: AbortSignal,
  ): Promise<Attachment[]>;
  read(attachmentId: string): Promise<Uint8Array>;
  remove(attachments: readonly Attachment[]): Promise<void>;
}
