// What stands between a PTY and the `task_logs` table: a buffer that coalesces
// output and flushes it on a timer.
//
// A run writes in whatever chunks its program happens to produce, a
// keystroke's echo or a spinner frame, which is one insert per few bytes if each
// goes straight to Postgres. Buffering makes a flush a row instead, and keeps the
// data path synchronous: recording is a push onto an array, so storing a log
// cannot slow down or fail the terminal producing it.

import { reason } from "../client/http.js";

export interface TaskLogSink {
  append(taskId: string, chunks: readonly string[]): Promise<void>;
}

export interface TaskLogRecorderOptions {
  store: TaskLogSink;
  // How long buffered output waits for company before it is written.
  flushMs?: number;
  // Buffered bytes that flush immediately rather than waiting out the interval, so
  // a run producing a lot of output writes in steady batches.
  flushBytes?: number;
  // The ceiling on what is held in memory. Reached only when flushes are not
  // draining, against an unreachable database, and then the oldest output is dropped:
  // a recorder must not grow until it takes the process down with it.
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
export class TaskLogRecorder {
  readonly #store: TaskLogSink;
  readonly #warn: (message: string) => void;
  readonly #flushMs: number;
  readonly #flushBytes: number;
  readonly #maxBufferedBytes: number;
  // taskId → the chunks not yet written, oldest first.
  #pending = new Map<string, string[]>();
  #bufferedBytes = 0;
  #timer: NodeJS.Timeout | undefined;
  // The writes in flight, chained: a task's rows are ordered by the id its insert
  // assigned, so two flushes must not overlap.
  #writing: Promise<void> = Promise.resolve();
  // Whether output is currently being dropped, so the warning is one per episode
  // rather than one per chunk.
  #dropping = false;
  #closed = false;

  constructor(options: TaskLogRecorderOptions) {
    this.#store = options.store;
    this.#warn = options.warn ?? (() => {});
    this.#flushMs = options.flushMs ?? DEFAULT_FLUSH_MS;
    this.#flushBytes = options.flushBytes ?? DEFAULT_FLUSH_BYTES;
    this.#maxBufferedBytes = options.maxBufferedBytes ?? DEFAULT_MAX_BUFFERED_BYTES;
  }

  // Buffers a chunk of `taskId`'s output. Synchronous and total: it is called from
  // a PTY's data handler.
  record(taskId: string, chunk: string): void {
    if (this.#closed || chunk === "") return;
    const chunks = this.#pending.get(taskId);
    if (chunks === undefined) this.#pending.set(taskId, [chunk]);
    else chunks.push(chunk);
    this.#bufferedBytes += Buffer.byteLength(chunk);

    if (this.#bufferedBytes > this.#maxBufferedBytes) this.#dropOldest();
    if (this.#bufferedBytes >= this.#flushBytes) void this.flush();
    else this.#schedule();
  }

  // Writes everything buffered and waits for it. Called on the interval, and by
  // `close`.
  async flush(): Promise<void> {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    // The catch keeps the chain usable: a rejection left in it would fail every
    // later flush too, and these are started by a timer with nobody to catch them.
    this.#writing = this.#writing
      .then(() => this.#drain())
      .catch((err: unknown) => {
        this.#warn(`Recording run output failed unexpectedly: ${reason(err)}`);
      });
    await this.#writing;
  }

  // Stops recording and writes what is left. After this a `record` is a no-op: the
  // runs are down, and the pool this writes through is about to close.
  async close(): Promise<void> {
    this.#closed = true;
    await this.flush();
  }

  #schedule(): void {
    if (this.#timer !== undefined) return;
    this.#timer = setTimeout(() => void this.flush(), this.#flushMs);
  }

  // Takes the whole buffer and writes it a task at a time. A batch that cannot be
  // written is dropped rather than retried: the next flush is already carrying
  // newer output, and a recorder that re-queues forever is the memory problem
  // `#dropOldest` exists to avoid.
  async #drain(): Promise<void> {
    if (this.#pending.size === 0) return;
    const batches = this.#pending;
    this.#pending = new Map();
    this.#bufferedBytes = 0;

    // One round trip per task rather than one after another: ordering matters
    // within a task, and each batch is a different one.
    await Promise.all(
      [...batches].map(async ([taskId, chunks]) => {
        try {
          await this.#store.append(taskId, chunks);
          this.#dropping = false;
        } catch (err) {
          this.#warn(`Session output for task "${taskId}" could not be recorded: ${reason(err)}`);
        }
      }),
    );
  }

  // Drops from the front: the oldest output, which is also the least likely to
  // explain whatever is going wrong right now.
  #dropOldest(): void {
    let dropped = 0;
    for (const [taskId, chunks] of this.#pending) {
      while (chunks.length > 0 && this.#bufferedBytes > this.#maxBufferedBytes) {
        const chunk = chunks.shift()!;
        this.#bufferedBytes -= Buffer.byteLength(chunk);
        dropped += 1;
      }
      if (chunks.length === 0) this.#pending.delete(taskId);
      if (this.#bufferedBytes <= this.#maxBufferedBytes) break;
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
