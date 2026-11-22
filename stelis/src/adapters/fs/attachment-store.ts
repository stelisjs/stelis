import { createWriteStream } from "node:fs";
import { mkdir, readdir, readFile, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { uuidv7 } from "uuidv7";
import {
  attachmentSchema,
  DEFAULT_UPLOADS,
  type Attachment,
  type UploadOptions,
} from "../../core/bots/definitions/attachment.js";
import type { ChatMessage } from "../../core/bots/definitions/bot.js";
import type {
  AttachmentSource,
  AttachmentStore,
  AttachmentWriter,
} from "../../core/bots/ports/attachments.js";
import {
  UnknownAttachment,
  UploadRefused,
} from "../../core/bots/errors/bot-errors.js";

function isAttachmentId(name: string): boolean {
  return attachmentSchema.shape.attachmentId.safeParse(name).success;
}

export class FileAttachmentStore implements AttachmentStore, AttachmentWriter {
  readonly dir: string;
  readonly maxFileSize: number;
  readonly maxFiles: number;

  constructor(projectRoot: string, options: UploadOptions = {}) {
    this.dir = resolve(projectRoot, options.dir ?? DEFAULT_UPLOADS.dir);
    this.maxFileSize = options.maxFileSize ?? DEFAULT_UPLOADS.maxFileSize;
    this.maxFiles = options.maxFiles ?? DEFAULT_UPLOADS.maxFiles;
  }

  path(attachmentId: string): string {
    if (!isAttachmentId(attachmentId)) {
      throw new UnknownAttachment();
    }
    return join(this.dir, attachmentId);
  }

  async read(attachmentId: string): Promise<Uint8Array> {
    try {
      return await readFile(this.path(attachmentId));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        throw new UnknownAttachment();
      }
      throw error;
    }
  }

  async remove(attachments: readonly Attachment[]): Promise<void> {
    await Promise.all(
      attachments.map((file) =>
        rm(this.path(file.attachmentId), { force: true }),
      ),
    );
  }

  async sweep(
    chats: readonly { messages: readonly ChatMessage[] }[],
  ): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const referenced = new Set(
      chats.flatMap((chat) =>
        chat.messages.flatMap(
          (message) =>
            message.attachments?.map((file) => file.attachmentId) ?? [],
        ),
      ),
    );
    const entries = await readdir(this.dir, { withFileTypes: true });
    await Promise.all(
      entries
        .filter(
          (entry) =>
            entry.isFile() &&
            !referenced.has(entry.name) &&
            isAttachmentId(entry.name),
        )
        .map((entry) => rm(join(this.dir, entry.name), { force: true })),
    );
  }

  async write(
    sources: Iterable<AttachmentSource> | AsyncIterable<AttachmentSource>,
    signal?: AbortSignal,
  ): Promise<Attachment[]> {
    if (Array.isArray(sources) && sources.length > this.maxFiles) {
      throw this.#tooMany();
    }
    await mkdir(this.dir, { recursive: true });
    const attachments: Attachment[] = [];
    try {
      for await (const source of sources) {
        if (attachments.length === this.maxFiles) {
          throw this.#tooMany();
        }
        signal?.throwIfAborted();
        attachments.push(await this.#stageWithRetries(source, signal));
      }
      signal?.throwIfAborted();
      await Promise.all(
        attachments.map(({ attachmentId }) =>
          rename(this.#temp(attachmentId), this.path(attachmentId)),
        ),
      );
      signal?.throwIfAborted();
      return attachments;
    } catch (error) {
      await this.remove(attachments);
      throw error;
    } finally {
      await Promise.all(
        attachments.map(({ attachmentId }) =>
          rm(this.#temp(attachmentId), { force: true }),
        ),
      );
    }
  }

  #tooMany(): UploadRefused {
    return new UploadRefused(`At most ${this.maxFiles} files are allowed.`, {
      tooLarge: true,
    });
  }

  async #stageWithRetries(
    source: AttachmentSource,
    signal?: AbortSignal,
  ): Promise<Attachment> {
    for (;;) {
      try {
        return await this.#stage(source, signal);
      } catch (error) {
        signal?.throwIfAborted();
        if (!(await source.retry?.(error))) {
          throw error;
        }
      }
    }
  }

  async #stage(
    source: AttachmentSource,
    signal?: AbortSignal,
  ): Promise<Attachment> {
    const attachment = {
      attachmentId: uuidv7(),
      filename: sanitizeFilename(source.filename),
      mediaType: sanitizeMediaType(source.mediaType ?? ""),
      size: 0,
    };
    const temp = this.#temp(attachment.attachmentId);
    try {
      const stream = await source.open(signal);
      const maxFileSize = this.maxFileSize;
      const counter = new Transform({
        transform(chunk: Uint8Array, _encoding, callback) {
          attachment.size += chunk.length;
          callback(
            attachment.size > maxFileSize
              ? new UploadRefused(
                  `Files must be at most ${maxFileSize} bytes.`,
                  { tooLarge: true },
                )
              : null,
            chunk,
          );
        },
      });
      await pipeline(
        stream,
        counter,
        createWriteStream(temp, { flags: "wx", mode: 0o600 }),
        {
          signal,
        },
      );
      return attachment;
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  #temp(attachmentId: string): string {
    return `${this.path(attachmentId)}.tmp`;
  }
}

function sanitizeFilename(filename = ""): string {
  const name = filename.replace(/\\/g, "/").split("/").at(-1) ?? "";
  return (
    name
      // oxlint-disable-next-line no-control-regex
      .replace(/[\x00-\x1f\x7f]/g, "")
      .slice(0, 255)
      .replace(/[\uD800-\uDBFF]$/, "") || "attachment"
  );
}

function sanitizeMediaType(mediaType: string): string {
  const token = "[!#$%&'*+.^_`|~0-9a-z-]+";
  return new RegExp(`^${token}/${token}$`, "i").test(mediaType)
    ? mediaType.toLowerCase()
    : "application/octet-stream";
}
