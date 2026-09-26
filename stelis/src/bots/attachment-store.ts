import { createWriteStream } from "node:fs";
import { mkdir, readdir, rename, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
import type { IncomingMessage } from "node:http";
import { pipeline } from "node:stream/promises";
import type { Readable } from "node:stream";
import { Busboy } from "@fastify/busboy";
import { uuidv7 } from "uuidv7";
import { HttpError } from "../tasks/errors.js";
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

export class AttachmentStore {
  readonly dir: string;
  readonly maxFileSize: number;
  readonly maxFiles: number;

  constructor(projectRoot: string, options: UploadOptions = {}) {
    this.dir = resolve(projectRoot, options.dir ?? DEFAULT_UPLOADS.dir);
    this.maxFileSize = options.maxFileSize ?? DEFAULT_UPLOADS.maxFileSize;
    this.maxFiles = options.maxFiles ?? DEFAULT_UPLOADS.maxFiles;
  }

  path(attachmentId: string): string {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(attachmentId)) {
      throw new HttpError(404, "unknown_attachment", "Unknown attachment.");
    }
    return join(this.dir, attachmentId);
  }

  forBot(message: ChatMessage): BotChatMessage {
    const { attachments, ...rest } = message;
    return attachments === undefined
      ? rest
      : {
          ...rest,
          attachments: attachments.map((file) => ({ ...file, path: this.path(file.attachmentId) })),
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
        .filter((entry) => !entry.isDirectory() && !referenced.has(entry.name))
        .map((entry) => rm(join(this.dir, entry.name), { force: true })),
    );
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
    const attachments: Attachment[] = [];
    const writes: Promise<void>[] = [];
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
      file.once("close", () => streams.delete(file));
      const attachmentId = uuidv7();
      file.on("limit", () => reject(`Files must be at most ${this.maxFileSize} bytes.`));
      const attachment = {
        attachmentId,
        filename: sanitizeFilename(filename),
        mediaType: sanitizeMediaType(mimeType),
        size: 0,
      };
      attachments.push(attachment);
      writes.push(
        pipeline(file, createWriteStream(this.#temp(attachmentId), { flags: "wx", mode: 0o600 }))
          .then(() => {
            attachment.size = file.bytesRead;
          })
          .catch((error: Error) => {
            failure ??= error;
            parser.destroy(error);
          }),
      );
    });
    parser.on("error", (error: Error) => {
      request.unpipe(parser);
      for (const stream of streams) stream.destroy(error);
      // Do not let Node drain an unfinished body after the error response.
      // Complete requests can still receive a normal HTTP error.
      if (!request.complete) request.destroy();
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
      await Promise.all(writes);
      if (failure) throw failure;
      if (attachments.length === 0) throw uploadError(400, "Attach at least one file.");
      for (const { attachmentId } of attachments) {
        await rename(this.#temp(attachmentId), this.path(attachmentId));
      }
      return { content, attachments };
    } catch (error) {
      await this.remove(attachments);
      throw error;
    } finally {
      request.removeListener("close", onClose);
      request.unpipe(parser);
      await Promise.all(
        attachments.map(({ attachmentId }) => rm(this.#temp(attachmentId), { force: true })),
      );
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
