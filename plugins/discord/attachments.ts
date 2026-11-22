import { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import type { API } from "@discordjs/core";
import type { z } from "zod";
import {
  UploadRefused,
  type Attachment,
  type AttachmentWriter,
  type HandlerContext,
} from "stelisjs";
import { authenticate, type DiscordOptions } from "./options.js";
import {
  discordMessage,
  type importPayload,
  type remoteAttachment,
} from "./schemas.js";
import type { MessageImportFailed } from "./events.js";

type RemoteAttachment = z.infer<typeof remoteAttachment>;
type Reason = z.infer<typeof MessageImportFailed.schema>["reason"];

export class AttachmentImportError extends Error {
  readonly reason: Reason;
  readonly attachmentId?: string;
  readonly retryable: boolean;
  constructor(reason: Reason, attachmentId?: string, retryable = false) {
    super(`Discord attachment import failed: ${reason}.`);
    this.reason = reason;
    this.attachmentId = attachmentId;
    this.retryable = retryable;
  }
}

function validate(
  file: RemoteAttachment,
  channelId: string,
  maxFileSize: number,
): void {
  if (file.size > maxFileSize) {
    throw new AttachmentImportError("file_too_large", file.id);
  }
  let url: URL;
  let filename: string;
  const prefix = `/attachments/${channelId}/${file.id}/`;
  try {
    url = new URL(file.url);
    filename = decodeURIComponent(url.pathname.slice(prefix.length));
  } catch {
    throw new AttachmentImportError("invalid_url", file.id);
  }
  if (
    url.protocol !== "https:" ||
    url.hostname !== "cdn.discordapp.com" ||
    url.username ||
    url.password ||
    url.port ||
    url.hash ||
    !url.pathname.startsWith(prefix) ||
    // oxlint-disable-next-line no-control-regex
    /[\\/\x00-\x1f\x7f]/.test(filename) ||
    !filename ||
    filename === "." ||
    filename === ".."
  ) {
    throw new AttachmentImportError("invalid_url", file.id);
  }
}

function downloadBody(
  stream: ReadableStream<Uint8Array>,
  requestSignal: AbortSignal,
  id: string,
): Readable {
  const body = Readable.fromWeb(
    stream as Parameters<typeof Readable.fromWeb>[0],
    {
      signal: requestSignal,
    },
  );
  return Readable.from(
    (async function* () {
      try {
        yield* body;
      } catch {
        throw new AttachmentImportError(
          requestSignal.aborted ? "timeout" : "download_failed",
          id,
          !requestSignal.aborted,
        );
      }
    })(),
  );
}

function downloadFailure(status: number): Reason {
  if (status >= 300 && status < 400) {
    return "redirect";
  }
  if (status === 404) {
    return "missing_file";
  }
  return "download_failed";
}

function retryAfter(response: Response): number {
  const value = response.headers.get("retry-after");
  if (value === null) {
    return 1_000;
  }
  const seconds = Number(value);
  if (Number.isFinite(seconds)) {
    return Math.max(0, seconds * 1_000);
  }
  const date = Date.parse(value);
  return Number.isFinite(date) ? Math.max(0, date - Date.now()) : 1_000;
}

export async function downloadAttachments(
  payload: z.infer<typeof importPayload>,
  store: AttachmentWriter,
  context: Pick<HandlerContext, "signal">,
  api: API,
  options: DiscordOptions,
): Promise<Attachment[]> {
  const files = payload.remoteAttachments ?? [];
  if (files.length > store.maxFiles) {
    throw new AttachmentImportError("too_many_files");
  }
  for (const file of files) {
    validate(file, payload.channelId, store.maxFileSize);
  }

  const budget = AbortSignal.timeout(120_000);
  const signal = AbortSignal.any([context.signal, budget]);
  let refreshed: RemoteAttachment[] | undefined;
  let currentId: string | undefined;
  const retried = new Set<string>();

  async function backoffOnce(id: string, ms = 1_000): Promise<boolean> {
    if (retried.has(id)) {
      return false;
    }
    retried.add(id);
    await delay(ms, undefined, { signal });
    return true;
  }

  async function refresh(id: string): Promise<RemoteAttachment> {
    if (refreshed === undefined) {
      try {
        authenticate(api.rest, options);
        signal.throwIfAborted();
        const response = await api.channels.getMessage(
          payload.channelId,
          payload.messageId,
          {
            signal,
          },
        );
        const message = discordMessage.parse(response);
        if (
          message.id !== payload.messageId ||
          message.channel_id !== payload.channelId
        ) {
          throw new Error("Message mismatch");
        }
        refreshed = message.attachments ?? [];
      } catch {
        signal.throwIfAborted();
        throw new AttachmentImportError("refresh_failed", id);
      }
    }
    const file = refreshed.find((file) => file.id === id);
    if (!file) {
      throw new AttachmentImportError("missing_file", id);
    }
    validate(file, payload.channelId, store.maxFileSize);
    return file;
  }

  async function backoffAfterFetchError(
    id: string,
    requestSignal: AbortSignal,
  ): Promise<void> {
    signal.throwIfAborted();
    if (requestSignal.aborted) {
      throw new AttachmentImportError("timeout", id);
    }
    if (!(await backoffOnce(id))) {
      throw new AttachmentImportError("download_failed", id);
    }
  }

  async function open(original: RemoteAttachment): Promise<Readable> {
    currentId = original.id;
    let file = original;
    let refreshedFile = false;
    for (;;) {
      signal.throwIfAborted();
      const requestSignal = AbortSignal.any([
        signal,
        AbortSignal.timeout(30_000),
      ]);
      let response: Response;
      try {
        response = await fetch(file.url, {
          signal: requestSignal,
          redirect: "manual",
        });
      } catch {
        await backoffAfterFetchError(file.id, requestSignal);
        continue;
      }
      if (response.ok && response.body) {
        return downloadBody(response.body, requestSignal, file.id);
      }
      await response.body?.cancel();
      if ([401, 403].includes(response.status) && !refreshedFile) {
        file = await refresh(file.id);
        refreshedFile = true;
        continue;
      }
      if (
        (response.status === 429 || response.status >= 500) &&
        (await backoffOnce(file.id, Math.min(retryAfter(response), 120_000)))
      ) {
        continue;
      }
      throw new AttachmentImportError(
        downloadFailure(response.status),
        file.id,
      );
    }
  }

  try {
    return await store.write(
      files.map((file) => ({
        filename: file.filename,
        mediaType: file.content_type,
        open: () => open(file),
        retry: async (error: unknown) =>
          error instanceof AttachmentImportError &&
          error.retryable &&
          backoffOnce(file.id),
      })),
      signal,
    );
  } catch (error) {
    context.signal.throwIfAborted();
    if (
      budget.aborted ||
      (error instanceof Error && error.name === "AbortError")
    ) {
      throw new AttachmentImportError("timeout", currentId);
    }
    if (error instanceof AttachmentImportError) {
      throw error;
    }
    if (error instanceof UploadRefused && error.tooLarge) {
      throw new AttachmentImportError("file_too_large", currentId);
    }
    throw new AttachmentImportError("storage_failed", currentId);
  }
}
