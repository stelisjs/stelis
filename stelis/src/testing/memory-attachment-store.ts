import { uuidv7 } from "uuidv7";
import {
  DEFAULT_UPLOADS,
  type Attachment,
  type UploadOptions,
} from "../core/bots/definitions/attachment.js";
import type { ChannelMessage } from "../core/bots/definitions/bot.js";
import type {
  AttachmentSource,
  AttachmentStore,
  AttachmentWriter,
} from "../core/bots/ports/attachments.js";
import {
  UnknownAttachment,
  UploadRefused,
} from "../core/bots/errors/bot-errors.js";

/**
 * An attachment store that keeps files in memory, under the same limits a project's
 * `uploads` config sets. `text` reads a stored file back.
 */
export class MemoryAttachmentStore
  implements AttachmentStore, AttachmentWriter
{
  readonly files = new Map<string, Uint8Array>();
  readonly maxFileSize: number;
  readonly maxFiles: number;

  constructor(options: Omit<UploadOptions, "dir"> = {}) {
    this.maxFileSize = options.maxFileSize ?? DEFAULT_UPLOADS.maxFileSize;
    this.maxFiles = options.maxFiles ?? DEFAULT_UPLOADS.maxFiles;
  }

  async write(
    sources: Iterable<AttachmentSource> | AsyncIterable<AttachmentSource>,
    signal?: AbortSignal,
  ): Promise<Attachment[]> {
    const written = new Map<string, Uint8Array>();
    const attachments: Attachment[] = [];
    for await (const source of sources) {
      signal?.throwIfAborted();
      if (attachments.length === this.maxFiles) {
        throw new UploadRefused(`At most ${this.maxFiles} files are allowed.`, {
          tooLarge: true,
        });
      }
      const bytes = await this.#read(source, signal);
      const attachment = {
        attachmentId: uuidv7(),
        filename: source.filename || "attachment",
        mediaType: source.mediaType || "application/octet-stream",
        size: bytes.length,
      };
      written.set(attachment.attachmentId, bytes);
      attachments.push(attachment);
    }
    for (const [attachmentId, bytes] of written) {
      this.files.set(attachmentId, bytes);
    }
    return attachments;
  }

  async read(attachmentId: string): Promise<Uint8Array> {
    const bytes = this.files.get(attachmentId);
    if (bytes === undefined) {
      throw new UnknownAttachment();
    }
    return bytes;
  }

  async remove(attachments: readonly Attachment[]): Promise<void> {
    for (const { attachmentId } of attachments) {
      this.files.delete(attachmentId);
    }
  }

  async sweep(
    chats: readonly { messages: readonly ChannelMessage[] }[],
  ): Promise<void> {
    const referenced = new Set(
      chats.flatMap((chat) =>
        chat.messages.flatMap(
          (message) =>
            message.attachments?.map((file) => file.attachmentId) ?? [],
        ),
      ),
    );
    for (const attachmentId of this.files.keys()) {
      if (!referenced.has(attachmentId)) {
        this.files.delete(attachmentId);
      }
    }
  }

  path(attachmentId: string): string {
    if (!this.files.has(attachmentId)) {
      throw new UnknownAttachment();
    }
    return `memory:${attachmentId}`;
  }

  text(attachmentId: string): string {
    const bytes = this.files.get(attachmentId);
    if (bytes === undefined) {
      throw new UnknownAttachment();
    }
    return new TextDecoder().decode(bytes);
  }

  async #read(
    source: AttachmentSource,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of await source.open(signal)) {
      size += chunk.length;
      if (size > this.maxFileSize) {
        throw new UploadRefused(
          `Files must be at most ${this.maxFileSize} bytes.`,
          {
            tooLarge: true,
          },
        );
      }
      chunks.push(chunk);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    return bytes;
  }
}
