import type { ApiAttachments } from "../../adapters/api-client/attachments.js";
import type { FileAttachmentStore } from "../../adapters/fs/attachment-store.js";
import type { Attachment } from "../../core/bots/definitions/attachment.js";
import type { ChannelMessage } from "../../core/bots/definitions/bot.js";
import { UnknownAttachment } from "../../core/bots/errors/bot-errors.js";
import type {
  AttachmentSource,
  AttachmentStore,
  AttachmentWriter,
} from "../../core/bots/ports/attachments.js";

export class ApiBackedAttachments implements AttachmentStore, AttachmentWriter {
  readonly #local: FileAttachmentStore;
  readonly #api: ApiAttachments;

  constructor(local: FileAttachmentStore, api: ApiAttachments) {
    this.#local = local;
    this.#api = api;
  }

  get maxFileSize(): number {
    return this.#local.maxFileSize;
  }

  get maxFiles(): number {
    return this.#local.maxFiles;
  }

  path(attachmentId: string): string {
    return this.#local.path(attachmentId);
  }

  async fetch(attachments: readonly Attachment[]): Promise<void> {
    for (const { attachmentId } of attachments) {
      if (!(await this.#local.has(attachmentId))) {
        await this.#local.keep(
          attachmentId,
          await this.#api.read(attachmentId),
        );
      }
    }
  }

  async read(attachmentId: string): Promise<Uint8Array> {
    try {
      return await this.#local.read(attachmentId);
    } catch (err) {
      if (!(err instanceof UnknownAttachment)) {
        throw err;
      }
    }
    const bytes = await this.#api.read(attachmentId);
    await this.#local.keep(attachmentId, bytes);
    return bytes;
  }

  async write(
    sources: Iterable<AttachmentSource> | AsyncIterable<AttachmentSource>,
    signal?: AbortSignal,
  ): Promise<Attachment[]> {
    const staged = await this.#local.write(sources, signal);
    try {
      if (staged.length === 0) {
        return [];
      }
      const files = await Promise.all(
        staged.map(async (file) => ({
          ...file,
          bytes: await this.#local.read(file.attachmentId),
        })),
      );
      const uploaded = await this.#api.upload(files);
      for (const [index, file] of uploaded.entries()) {
        await this.#local.keep(file.attachmentId, files[index]!.bytes);
      }
      return uploaded;
    } finally {
      await this.#local.remove(staged);
    }
  }

  remove(attachments: readonly Attachment[]): Promise<void> {
    return this.#local.remove(attachments);
  }

  sweep(
    chats: readonly { messages: readonly ChannelMessage[] }[],
  ): Promise<void> {
    return this.#local.sweep(chats);
  }
}
