import { uuidv7 } from "uuidv7";
import type { Bucket } from "../../runs/ports/bucket.js";
import {
  DEFAULT_UPLOADS,
  isAttachmentId,
  sanitizeFilename,
  sanitizeMediaType,
  type Attachment,
  type UploadOptions,
} from "../definitions/attachment.js";
import { UnknownAttachment, UploadRefused } from "../errors/bot-errors.js";
import type {
  AttachmentSource,
  AttachmentWriter,
} from "../ports/attachments.js";

export interface AttachmentFile {
  bytes: Uint8Array;
  filename: string;
  mediaType: string;
}

export class BucketAttachments implements AttachmentWriter {
  readonly maxFileSize: number;
  readonly maxFiles: number;
  readonly #bucket: Bucket;

  constructor(bucket: Bucket, options: UploadOptions = {}) {
    this.#bucket = bucket;
    this.maxFileSize = options.maxFileSize ?? DEFAULT_UPLOADS.maxFileSize;
    this.maxFiles = options.maxFiles ?? DEFAULT_UPLOADS.maxFiles;
  }

  async write(
    sources: Iterable<AttachmentSource> | AsyncIterable<AttachmentSource>,
    signal?: AbortSignal,
  ): Promise<Attachment[]> {
    const attachments: Attachment[] = [];
    try {
      for await (const source of sources) {
        if (attachments.length === this.maxFiles) {
          throw new UploadRefused(
            `At most ${this.maxFiles} files are allowed.`,
            { tooLarge: true },
          );
        }
        signal?.throwIfAborted();
        const bytes = await this.#bytesOf(source, signal);
        const attachment: Attachment = {
          attachmentId: uuidv7(),
          filename: sanitizeFilename(source.filename),
          mediaType: sanitizeMediaType(source.mediaType ?? ""),
          size: bytes.length,
        };
        await this.#bucket.put(bucketKey(attachment.attachmentId), bytes, {
          contentType: attachment.mediaType,
          filename: attachment.filename,
        });
        attachments.push(attachment);
      }
      return attachments;
    } catch (error) {
      await this.remove(attachments);
      throw error;
    }
  }

  async read(attachmentId: string): Promise<Uint8Array> {
    return (await this.file(attachmentId)).bytes;
  }

  async file(attachmentId: string): Promise<AttachmentFile> {
    const file = isAttachmentId(attachmentId)
      ? await this.#bucket.get(bucketKey(attachmentId))
      : undefined;
    if (file === undefined) {
      throw new UnknownAttachment();
    }
    return {
      bytes: await file.bytes(),
      filename: file.filename ?? "attachment",
      mediaType: file.contentType ?? "application/octet-stream",
    };
  }

  async remove(attachments: readonly Attachment[]): Promise<void> {
    await this.#bucket.delete(
      attachments.map((file) => bucketKey(file.attachmentId)),
    );
  }

  async #bytesOf(
    source: AttachmentSource,
    signal: AbortSignal | undefined,
  ): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    let size = 0;
    for await (const part of await source.open(signal)) {
      size += part.length;
      if (size > this.maxFileSize) {
        throw new UploadRefused(
          `Files must be at most ${this.maxFileSize} bytes.`,
          { tooLarge: true },
        );
      }
      parts.push(part);
    }
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const part of parts) {
      bytes.set(part, offset);
      offset += part.length;
    }
    return bytes;
  }
}

function bucketKey(attachmentId: string): string {
  return `attachments/${attachmentId}`;
}
