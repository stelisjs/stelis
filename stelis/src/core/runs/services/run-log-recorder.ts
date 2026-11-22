import { reason } from "../../../shared/reason.js";
import type { RunLogSink } from "../ports/run-log.js";

export interface RunLogRecorderOptions {
  store: RunLogSink;
  flushMs?: number;
  flushBytes?: number;
  maxBufferedBytes?: number;
  warn?(message: string): void;
}

const DEFAULT_FLUSH_MS = 250;
const DEFAULT_FLUSH_BYTES = 64 * 1024;
const DEFAULT_MAX_BUFFERED_BYTES = 8 * 1024 * 1024;

/**
 * Records a run's output for later reading. Nothing here throws or rejects
 * into its caller: a failed write is warned about and dropped, because a log that
 * cannot be stored is a worse thing to fail a run over than to lose.
 */
export class RunLogRecorder {
  readonly #store: RunLogSink;
  readonly #warn: (message: string) => void;
  readonly #flushMs: number;
  readonly #flushBytes: number;
  readonly #maxBufferedBytes: number;
  #pendingByRunId = new Map<string, string[]>();
  #bufferedBytes = 0;
  #timer: ReturnType<typeof setTimeout> | undefined;
  #writeChain: Promise<void> = Promise.resolve();
  #dropping = false;
  #closed = false;

  constructor(options: RunLogRecorderOptions) {
    this.#store = options.store;
    this.#warn = options.warn ?? (() => {});
    this.#flushMs = options.flushMs ?? DEFAULT_FLUSH_MS;
    this.#flushBytes = options.flushBytes ?? DEFAULT_FLUSH_BYTES;
    this.#maxBufferedBytes =
      options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  }

  record(runId: string, chunk: string): void {
    if (this.#closed || chunk === "") {
      return;
    }
    const chunks = this.#pendingByRunId.get(runId);
    if (chunks === undefined) {
      this.#pendingByRunId.set(runId, [chunk]);
    } else {
      chunks.push(chunk);
    }
    this.#bufferedBytes += byteLength(chunk);

    if (this.#bufferedBytes > this.#maxBufferedBytes) {
      this.#dropOldest();
    }
    if (this.#bufferedBytes >= this.#flushBytes) {
      void this.flush();
    } else {
      this.#schedule();
    }
  }

  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#writeChain = this.#writeChain
      .then(() => this.#drain())
      .catch((err: unknown) => {
        this.#warn(`Recording run output failed unexpectedly: ${reason(err)}`);
      });
    await this.#writeChain;
  }

  async close(): Promise<void> {
    this.#closed = true;
    await this.flush();
  }

  #schedule(): void {
    if (this.#timer !== undefined) {
      return;
    }
    this.#timer = setTimeout(() => void this.flush(), this.#flushMs);
  }

  async #drain(): Promise<void> {
    if (this.#pendingByRunId.size === 0) {
      return;
    }
    const batches = this.#pendingByRunId;
    this.#pendingByRunId = new Map();
    this.#bufferedBytes = 0;

    await Promise.all(
      [...batches].map(async ([runId, chunks]) => {
        try {
          await this.#store.append(runId, chunks);
          this.#dropping = false;
        } catch (err) {
          this.#warn(
            `Session output for run "${runId}" could not be recorded: ${reason(err)}`,
          );
        }
      }),
    );
  }

  #dropOldest(): void {
    let dropped = 0;
    for (const [runId, chunks] of this.#pendingByRunId) {
      while (
        chunks.length > 0 &&
        this.#bufferedBytes > this.#maxBufferedBytes
      ) {
        const chunk = chunks.shift()!;
        this.#bufferedBytes -= byteLength(chunk);
        dropped += 1;
      }
      if (chunks.length === 0) {
        this.#pendingByRunId.delete(runId);
      }
      if (this.#bufferedBytes <= this.#maxBufferedBytes) {
        break;
      }
    }
    if (dropped > 0 && !this.#dropping) {
      this.#dropping = true;
      this.#warn(
        `Session output is being dropped: more than ${this.#maxBufferedBytes} bytes are ` +
          "buffered and not reaching Postgres.",
      );
    }
  }
}

export function note(text: string): string {
  return `\x1b[2m[stelis] ${text}\x1b[0m\r\n`;
}

const encoder = new TextEncoder();

function byteLength(chunk: string): number {
  return encoder.encode(chunk).byteLength;
}
