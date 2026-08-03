import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { TaskLogRecorder, type TaskLogSink } from "../task-log-recorder.js";

// What the recorder wrote, in the order it wrote it, and the failures it can be
// made to hit.
class FakeStore implements TaskLogSink {
  readonly appends: { taskId: string; chunks: string[] }[] = [];
  fail: string | undefined;
  #blocked: { held: Promise<void>; release: () => void } | undefined;

  // Holds every append open until `release`, so a test can record behind a write
  // that has not finished.
  block(): void {
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    this.#blocked = { held, release };
  }

  release(): void {
    const blocked = this.#blocked;
    this.#blocked = undefined;
    blocked?.release();
  }

  async append(taskId: string, chunks: readonly string[]): Promise<void> {
    if (this.#blocked !== undefined) await this.#blocked.held;
    if (this.fail !== undefined) throw new Error(this.fail);
    this.appends.push({ taskId, chunks: [...chunks] });
  }

  chunksFor(taskId: string): string[] {
    return this.appends.filter((a) => a.taskId === taskId).flatMap((a) => a.chunks);
  }
}

let store: FakeStore;
let warnings: string[];

beforeEach(() => {
  vi.useFakeTimers();
  store = new FakeStore();
  warnings = [];
});

afterEach(() => {
  vi.useRealTimers();
});

function recorder(options: { flushBytes?: number; maxBufferedBytes?: number } = {}) {
  return new TaskLogRecorder({
    store,
    flushMs: 100,
    warn: (message) => warnings.push(message),
    ...options,
  });
}

describe("record", () => {
  test("writes nothing until the interval elapses", async () => {
    const log = recorder();
    log.record("t1", "a");
    log.record("t1", "b");
    expect(store.appends).toEqual([]);

    await vi.advanceTimersByTimeAsync(100);
    expect(store.appends).toEqual([{ taskId: "t1", chunks: ["a", "b"] }]);
  });

  test("keeps each task's output separate", async () => {
    const log = recorder();
    log.record("t1", "one");
    log.record("t2", "two");
    log.record("t1", "three");

    await vi.advanceTimersByTimeAsync(100);
    expect(store.chunksFor("t1")).toEqual(["one", "three"]);
    expect(store.chunksFor("t2")).toEqual(["two"]);
  });

  test("flushes early once enough is buffered", async () => {
    const log = recorder({ flushBytes: 4 });
    log.record("t1", "abcd");
    // The flush is started synchronously; the write itself is a promise.
    await vi.advanceTimersByTimeAsync(0);
    expect(store.chunksFor("t1")).toEqual(["abcd"]);
  });

  test("ignores empty chunks", async () => {
    const log = recorder();
    log.record("t1", "");
    await vi.advanceTimersByTimeAsync(100);
    expect(store.appends).toEqual([]);
  });

  test("keeps order when a flush is still in flight", async () => {
    const log = recorder();
    log.record("t1", "first");
    // Holds the first write open, records more behind it, then lets it finish.
    store.block();
    const flushed = log.flush();
    log.record("t1", "second");
    await vi.advanceTimersByTimeAsync(0);
    store.release();
    await flushed;
    await vi.advanceTimersByTimeAsync(100);

    expect(store.chunksFor("t1")).toEqual(["first", "second"]);
  });
});

describe("a failing store", () => {
  test("warns and drops the batch rather than rejecting", async () => {
    const log = recorder();
    store.fail = "connection terminated";
    log.record("t1", "lost");
    await expect(log.flush()).resolves.toBeUndefined();
    expect(warnings).toEqual([
      'Session output for task "t1" could not be recorded: connection terminated',
    ]);

    // The next flush carries only what came after it: a dropped batch is not retried.
    store.fail = undefined;
    log.record("t1", "kept");
    await log.flush();
    expect(store.chunksFor("t1")).toEqual(["kept"]);
  });

  test("drops the oldest output rather than buffering without bound", async () => {
    const log = recorder({ flushBytes: 1_000, maxBufferedBytes: 8 });
    for (const chunk of ["1111", "2222", "3333"]) log.record("t1", chunk);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain("Session output is being dropped");

    await log.flush();
    expect(store.chunksFor("t1")).toEqual(["2222", "3333"]);
  });

  test("warns once per episode, not once per chunk", async () => {
    const log = recorder({ flushBytes: 1_000, maxBufferedBytes: 4 });
    for (const chunk of ["1111", "2222", "3333"]) log.record("t1", chunk);
    expect(warnings).toHaveLength(1);
  });
});

describe("close", () => {
  test("writes what is still buffered", async () => {
    const log = recorder();
    log.record("t1", "last words");
    await log.close();
    expect(store.chunksFor("t1")).toEqual(["last words"]);
  });

  test("stops recording", async () => {
    const log = recorder();
    await log.close();
    log.record("t1", "too late");
    await vi.advanceTimersByTimeAsync(100);
    expect(store.appends).toEqual([]);
  });
});
