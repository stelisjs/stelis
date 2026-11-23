import type { IncomingMessage } from "node:http";
import type { Readable } from "node:stream";
import { Busboy } from "@fastify/busboy";
import type { ChatUpload } from "../../../core/bots/services/chat-service.js";
import type { AttachmentSource } from "../../../core/bots/ports/attachments.js";
import { UploadRefused } from "../../../core/bots/errors/bot-errors.js";

export interface MultipartLimits {
  maxFileSize: number;
  maxFiles: number;
}

export function readMultipart(
  request: IncomingMessage,
  limits: MultipartLimits,
): ChatUpload {
  let content = "";
  return {
    get content() {
      return content;
    },
    files: fileParts(request, limits, (value) => {
      content = value;
    }),
  };
}

async function* fileParts(
  request: IncomingMessage,
  { maxFileSize, maxFiles }: MultipartLimits,
  setContent: (content: string) => void,
): AsyncGenerator<AttachmentSource> {
  let parser: InstanceType<typeof Busboy>;
  try {
    parser = new Busboy({
      headers: { "content-type": request.headers["content-type"] ?? "" },
      defCharset: "utf8",
      preservePath: true,
      limits: {
        fileSize: maxFileSize,
        files: maxFiles,
        fields: 1,
        fieldSize: 256 * 1024,
        parts: maxFiles + 2,
      },
    });
  } catch {
    throw new UploadRefused("Invalid multipart body.");
  }
  const queue: AttachmentSource[] = [];
  const streams = new Set<Readable>();
  let failure: UploadRefused | undefined;
  let finished = false;
  let wake: (() => void) | undefined;
  const notify = () => {
    const resume = wake;
    wake = undefined;
    resume?.();
  };
  const refuse = (message: string, tooLarge = true) => {
    failure ??= new UploadRefused(message, { tooLarge });
    parser.destroy(failure);
  };
  parser.on("field", (name, value, nameTruncated, valueTruncated) => {
    if (name !== "content") {
      refuse("Only the content field is supported.", false);
    }
    if (valueTruncated || nameTruncated) {
      refuse("Message content is too large.");
    }
    setContent(value);
  });
  parser.on("filesLimit", () =>
    refuse(`At most ${maxFiles} files are allowed.`),
  );
  parser.on("fieldsLimit", () =>
    refuse("Only one content field is allowed.", false),
  );
  parser.on("partsLimit", () => refuse("Too many multipart parts."));
  parser.on("file", (_name, file, filename, _encoding, mimeType) => {
    streams.add(file);
    file.on("error", () => {});
    file.once("close", () => streams.delete(file));
    file.on("limit", () =>
      refuse(`Files must be at most ${maxFileSize} bytes.`),
    );
    queue.push({ filename, mediaType: mimeType, open: async () => file });
    notify();
  });
  parser.once("finish", () => {
    finished = true;
    notify();
  });
  parser.on("error", (error: Error) => {
    failure ??= new UploadRefused(error.message);
    request.unpipe(parser);
    for (const stream of streams) {
      stream.destroy(failure);
    }
    request.pause();
    notify();
  });
  const onClose = () => {
    if (!request.complete) {
      refuse("Upload interrupted.", false);
    }
  };
  request.once("close", onClose);
  request.pipe(parser);
  if (request.destroyed) {
    onClose();
  }

  try {
    for (;;) {
      if (failure !== undefined) {
        throw failure;
      }
      const next = queue.shift();
      if (next !== undefined) {
        yield next;
        continue;
      }
      if (finished) {
        return;
      }
      await new Promise<void>((resolve) => (wake = resolve));
    }
  } finally {
    request.removeListener("close", onClose);
    request.unpipe(parser);
    if (!finished) {
      for (const stream of streams) {
        stream.destroy();
      }
      parser.destroy();
      request.pause();
    }
  }
}
