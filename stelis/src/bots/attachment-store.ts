import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import { Transform, type Readable } from "node:stream";
import { attachmentSchema } from "./attachment.js";
import { Busboy } from "@fastify/busboy";
import { uuidv7 } from "uuidv7";
import { HttpError } from "../runs/errors.js";
import type { Attachment } from "./attachment.js";
import type { BotChatMessage, ChatMessage } from "./bot.js";

export interface UploadOptions {
  dir?: string;
  maxFileSize?: number;
  maxFiles?: number;
}

export const DEFAULT_UPLOADS: Required<UploadOptions> = {
  dir: ".stelis/uploads",
  maxFileSize: 25 * 1024 * 1024,
  maxFiles: 5,
};

function uploadError(status: number, message: string): HttpError {
  return new HttpError(status, "invalid_upload", message);
}

function isAttachmentId(name: string): boolean {
  return attachmentSchema.shape.attachmentId.safeParse(name).success;
}

// Sources are opened one at a time, after validating the batch count.
export interface AttachmentSource {
  filename?: string;
  mediaType?: string;
  open(signal?: AbortSignal): Promise<Readable>;
  // Called after a failed attempt has been removed, before reopening the source.
  retry?(error: unknown): Promise<boolean>;
}

export interface AttachmentWriter {
  readonly maxFileSize: number;
  readonly maxFiles: number;
  write(sources: readonly AttachmentSource[], signal?: AbortSignal): Promise<Attachment[]>;
  remove(attachments: readonly Attachment[]): Promise<void>;
}

export class AttachmentStore {
  readonly dir: string;
  readonly maxFileSize: number;
  readonly maxFiles: number;
  #baseUrl = "";

  constructor(projectRoot: string, options: UploadOptions = {}) {
    this.dir = resolve(projectRoot, options.dir ?? DEFAULT_UPLOADS.dir);
    this.maxFileSize = options.maxFileSize ?? DEFAULT_UPLOADS.maxFileSize;
    this.maxFiles = options.maxFiles ?? DEFAULT_UPLOADS.maxFiles;
  }

  path(attachmentId: string): string {
    if (!isAttachmentId(attachmentId)) {
      throw new HttpError(404, "unknown_attachment", "Unknown attachment.");
    }
    return join(this.dir, attachmentId);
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
            path: this.path(file.attachmentId),
            url: this.url(message.chatId, file.attachmentId),
          })),
        };
  }

  async remove(attachments: readonly Attachment[]): Promise<void> {
    await Promise.all(attachments.map((file) => rm(this.path(file.attachmentId), { force: true })));
  }

  // Run after replay, before accepting requests or starting bot sessions.
  async sweep(chats: readonly { messages: readonly ChatMessage[] }[]): Promise<void> {
    await mkdir(this.dir, { recursive: true });
    const referenced = new Set(
      chats.flatMap((chat) =>
        chat.messages.flatMap(
          (message) => message.attachments?.map((file) => file.attachmentId) ?? [],
        ),
      ),
    );
    const entries = await readdir(this.dir, { withFileTypes: true });
    await Promise.all(
      entries
        .filter(
          (entry) => entry.isFile() && !referenced.has(entry.name) && isAttachmentId(entry.name),
        )
        .map((entry) => rm(join(this.dir, entry.name), { force: true })),
    );
  }

  async write(sources: readonly AttachmentSource[], signal?: AbortSignal): Promise<Attachment[]> {
    if (sources.length > this.maxFiles)
      throw uploadError(413, `At most ${this.maxFiles} files are allowed.`);
    await mkdir(this.dir, { recursive: true });
    const attachments: Attachment[] = [];
    try {
      for (const source of sources) {
        signal?.throwIfAborted();
        for (;;) {
          try {
            attachments.push(await this.#stage(source, signal));
            break;
          } catch (error) {
            signal?.throwIfAborted();
            if (!(await source.retry?.(error))) throw error;
          }
        }
      }
      await this.#finalize(attachments, signal);
      return attachments;
    } catch (error) {
      await this.remove(attachments);
      throw error;
    } finally {
      await this.#removeStaged(attachments);
    }
  }

  async #finalize(attachments: readonly Attachment[], signal?: AbortSignal): Promise<void> {
    signal?.throwIfAborted();
    await Promise.all(
      attachments.map(({ attachmentId }) =>
        rename(this.#temp(attachmentId), this.path(attachmentId)),
      ),
    );
    signal?.throwIfAborted();
  }

  async #removeStaged(attachments: readonly Attachment[]): Promise<void> {
    await Promise.all(
      attachments.map(({ attachmentId }) => rm(this.#temp(attachmentId), { force: true })),
    );
  }

  async #stage(source: AttachmentSource, signal?: AbortSignal): Promise<Attachment> {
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
        transform(chunk, _encoding, callback) {
          attachment.size += chunk.length;
          callback(
            attachment.size > maxFileSize
              ? uploadError(413, `Files must be at most ${maxFileSize} bytes.`)
              : null,
            chunk,
          );
        },
      });
      await pipeline(stream, counter, createWriteStream(temp, { flags: "wx", mode: 0o600 }), {
        signal,
      });
      return attachment;
    } catch (error) {
      await rm(temp, { force: true });
      throw error;
    }
  }

  async receive(request: IncomingMessage): Promise<{ content: string; attachments: Attachment[] }> {
    let parser: InstanceType<typeof Busboy>;
    try {
      parser = new Busboy({
        headers: { "content-type": request.headers["content-type"] ?? "" },
        defCharset: "utf8",
        preservePath: true,
        limits: {
          fileSize: this.maxFileSize,
          files: this.maxFiles,
          fields: 1,
          fieldSize: 256 * 1024,
          parts: this.maxFiles + 2,
        },
      });
    } catch {
      throw uploadError(400, "Invalid multipart body.");
    }
    await mkdir(this.dir, { recursive: true });
    let attachments: Attachment[] = [];
    const writes: Promise<Attachment>[] = [];
    const streams = new Set<Readable>();
    let content = "";
    let failure: Error | undefined;
    const reject = (message: string, status = 413) => {
      failure ??= uploadError(status, message);
      parser.destroy(failure);
    };
    parser.on("field", (name, value, nameTruncated, valueTruncated) => {
      if (name !== "content") reject("Only the content field is supported.", 400);
      if (valueTruncated || nameTruncated) reject("Message content is too large.");
      content = value;
    });
    parser.on("filesLimit", () => reject(`At most ${this.maxFiles} files are allowed.`));
    parser.on("fieldsLimit", () => reject("Only one content field is allowed.", 400));
    parser.on("partsLimit", () => reject("Too many multipart parts."));
    parser.on("file", (_name, file, filename, _encoding, mimeType) => {
      streams.add(file);
      file.on("error", () => {});
      file.once("close", () => streams.delete(file));
      file.on("limit", () => reject(`Files must be at most ${this.maxFileSize} bytes.`));
      const write = this.#stage({ filename, mediaType: mimeType, open: async () => file });
      write.catch((error: Error) => {
        failure ??= error;
        parser.destroy(error);
      });
      writes.push(write);
    });
    parser.on("error", (error: Error) => {
      request.unpipe(parser);
      for (const stream of streams) stream.destroy(error);
      // The HTTP error handler flushes the response before closing an unfinished request.
      request.pause();
    });
    const onClose = () => {
      if (!request.complete) parser.destroy(uploadError(400, "Upload interrupted."));
    };
    request.once("close", onClose);
    try {
      await new Promise<void>((resolve, reject) => {
        parser.once("finish", resolve);
        parser.once("error", reject);
        request.pipe(parser);
        if (request.destroyed) onClose();
      }).catch((error: Error) => {
        failure ??= uploadError(400, error.message);
      });
      attachments = (await Promise.allSettled(writes)).flatMap((write) =>
        write.status === "fulfilled" ? [write.value] : [],
      );
      if (failure) throw failure;
      if (attachments.length === 0) throw uploadError(400, "Attach at least one file.");
      await this.#finalize(attachments);
      return { content, attachments };
    } catch (error) {
      await this.remove(attachments);
      throw error;
    } finally {
      request.removeListener("close", onClose);
      request.unpipe(parser);
      await this.#removeStaged(attachments);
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
