import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildEventRegistry, type Envelope, type PendingEvent } from "../../src/event.js";
import { EventLog, type EventLogStore } from "../../src/event-log.js";
import { DEFAULT_STREAM } from "../../src/event-store.js";
import type {
  AppendResult,
  AppendToStream,
  ReadOptions,
  StoredEventRow,
} from "../../src/event-store.js";
import {
  foldTask,
  nextTaskId,
  TaskBoard,
  type TaskMap,
} from "../../src/task-board.js";
import { taskEvents } from "../../src/task-events.js";

const registry = buildEventRegistry(taskEvents);

// Builds an enveloped lifecycle event with a monotonically increasing position.
// `overrides` sets envelope fields the fold reads (pipelineId, correlationId,
// timestamp).
let position = 0;
function enveloped(
  pending: PendingEvent,
  overrides: Partial<Envelope> = {},
): Envelope {
  position += 1;
  return {
    id: `e-${position}`,
    type: pending.type,
    payload: pending.payload,
    correlationId: "corr-1",
    origin: "test",
    timestamp: new Date(position * 1000),
    position,
    streamId: DEFAULT_STREAM,
    ...overrides,
  };
}

beforeEach(() => {
  position = 0;
});

const dispatch = (taskId: string, overrides: Partial<Envelope> = {}) =>
  enveloped(
    taskEvents.TaskDispatched.create({
      taskId,
      taskType: "rebase",
      input: { owner: "acme", repo: "web", branch: "feat" },
      prompt: "rebase please",
    }),
    overrides,
  );

// Folds a sequence from empty state.
function fold(events: Envelope[], warn?: (m: string) => void): TaskMap {
  return events.reduce((state, e) => foldTask(state, e, warn), new Map() as TaskMap);
}

describe("foldTask lifecycle", () => {
  test("full happy path Dispatched -> Claimed -> AskPending -> Answered -> Succeeded", () => {
    const events = [
      dispatch("t-1", { pipelineId: "p1" }),
      enveloped(taskEvents.TaskClaimed.create({ taskId: "t-1" })),
      enveloped(
        taskEvents.TaskAskPending.create({
          taskId: "t-1",
          question: "keep both?",
          context: "conflict in x.ts",
        }),
      ),
      enveloped(taskEvents.TaskAnswered.create({ taskId: "t-1", answer: "yes" })),
      enveloped(taskEvents.TaskSucceeded.create({ taskId: "t-1", data: { summary: "done" } })),
    ];

    const task = fold(events).get("t-1")!;
    expect(task.status).toBe("succeeded");
    expect(task.taskType).toBe("rebase");
    expect(task.input).toEqual({ owner: "acme", repo: "web", branch: "feat" });
    expect(task.prompt).toBe("rebase please");
    expect(task.pipelineId).toBe("p1");
    expect(task.correlationId).toBe("corr-1");
    expect(task.dispatchedAt).toEqual(new Date(1000));
    expect(task.dispatchPosition).toBe(1);
    expect(task.answer).toBe("yes");
    expect(task.data).toEqual({ summary: "done" });
    expect(task.openAsk).toBeUndefined();
  });

  test("records the open ask while awaiting a human", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(
        taskEvents.TaskAskPending.create({ taskId: "t-1", question: "which base?" }),
      ),
    ]).get("t-1")!;
    expect(task.status).toBe("awaiting_human");
    expect(task.openAsk).toEqual({
      question: "which base?",
      context: undefined,
      askedAt: new Date(2000),
    });
  });

  test("success from pending (never claimed) works", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(taskEvents.TaskSucceeded.create({ taskId: "t-1", data: {} })),
    ]).get("t-1")!;
    expect(task.status).toBe("succeeded");
  });

  test("completion with an open ask clears the ask", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(taskEvents.TaskAskPending.create({ taskId: "t-1", question: "?" })),
      enveloped(taskEvents.TaskFailed.create({ taskId: "t-1", data: { reason: "x" } })),
    ]).get("t-1")!;
    expect(task.status).toBe("failed");
    expect(task.openAsk).toBeUndefined();
    expect(task.data).toEqual({ reason: "x" });
  });

  test("completion on an already-terminal task leaves state unchanged", () => {
    const warn = vi.fn();
    const first = fold([
      dispatch("t-1"),
      enveloped(taskEvents.TaskSucceeded.create({ taskId: "t-1", data: { n: 1 } })),
    ]);
    const after = foldTask(
      first,
      enveloped(taskEvents.TaskFailed.create({ taskId: "t-1", data: { n: 2 } })),
      warn,
    );
    expect(after).toBe(first);
    expect(after.get("t-1")!.status).toBe("succeeded");
    expect(after.get("t-1")!.data).toEqual({ n: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already-terminal/));
  });
});

describe("foldTask ignores bad events with a warning", () => {
  test("never throws and leaves state unchanged for unknown tasks", () => {
    const warn = vi.fn();
    const state = fold([dispatch("t-1")]);
    const after = foldTask(
      state,
      enveloped(taskEvents.TaskClaimed.create({ taskId: "t-99" })),
      warn,
    );
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unknown task "t-99"/));
  });

  test("answered with no open ask is ignored", () => {
    const warn = vi.fn();
    const state = fold([
      dispatch("t-1"),
      enveloped(taskEvents.TaskClaimed.create({ taskId: "t-1" })),
    ]);
    const after = foldTask(
      state,
      enveloped(taskEvents.TaskAnswered.create({ taskId: "t-1", answer: "hi" })),
      warn,
    );
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/no open ask/));
  });

  test("a second ask while one is already open is ignored", () => {
    const warn = vi.fn();
    const state = fold([
      dispatch("t-1"),
      enveloped(taskEvents.TaskAskPending.create({ taskId: "t-1", question: "first?" })),
    ]);
    const after = foldTask(
      state,
      enveloped(taskEvents.TaskAskPending.create({ taskId: "t-1", question: "second?" })),
      warn,
    );
    expect(after).toBe(state);
    expect(after.get("t-1")!.openAsk!.question).toBe("first?");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already open/));
  });

  test("duplicate dispatch is ignored", () => {
    const warn = vi.fn();
    const state = fold([dispatch("t-1")]);
    const after = foldTask(state, dispatch("t-1"), warn);
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already-dispatched/));
  });

  test("non-lifecycle events pass through untouched without warning", () => {
    const warn = vi.fn();
    const state = fold([dispatch("t-1")]);
    const other = enveloped({ type: "SomethingElse", payload: {} });
    const after = foldTask(state, other, warn);
    expect(after).toBe(state);
    expect(warn).not.toHaveBeenCalled();
  });
});

describe("nextTaskId", () => {
  test("starts at t-1 for empty state", () => {
    expect(nextTaskId(new Map())).toBe("t-1");
  });

  test("is one past the highest integer seen", () => {
    const state = fold([dispatch("t-1"), dispatch("t-7"), dispatch("t-3")]);
    expect(nextTaskId(state)).toBe("t-8");
  });
});

// A store that replays committed rows, so a real EventLog exercises the board's
// rebuild and live subscription paths.
class MemoryStore implements EventLogStore {
  committed: StoredEventRow[] = [];
  next = 1;

  append(batch: AppendToStream): Promise<AppendResult[]> {
    const results = batch.events.map<AppendResult>((row) => {
      const globalPosition = this.next++;
      this.committed.push({
        globalPosition,
        streamId: batch.streamId ?? DEFAULT_STREAM,
        version: null,
        type: row.type,
        payload: row.payload,
        metadata: row.metadata,
        createdAt: new Date(),
      });
      return { position: globalPosition, version: null };
    });
    return Promise.resolve(results);
  }

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const from = options.fromPosition ?? 0;
    const types = options.types ? new Set(options.types) : undefined;
    for (const row of this.committed) {
      if (row.globalPosition <= from) continue;
      if (types && !types.has(row.type)) continue;
      yield row;
    }
  }
}

// Lets live events fanned out by `append` drain into the board's live tail
// before assertions, since that folding happens asynchronously.
const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

// A store whose replay pauses before its first matching row, so a test can
// commit a lifecycle event while the boot replay is mid-flight.
class GatedStore extends MemoryStore {
  gate: Promise<void> | undefined;

  async *read(options: ReadOptions = {}): AsyncGenerator<StoredEventRow> {
    const from = options.fromPosition ?? 0;
    const types = options.types ? new Set(options.types) : undefined;
    let opened = false;
    for (const row of this.committed) {
      if (row.globalPosition <= from) continue;
      if (types && !types.has(row.type)) continue;
      if (!opened && this.gate) {
        await this.gate;
        opened = true;
      }
      yield row;
    }
  }
}

describe("TaskBoard", () => {
  let log: EventLog;

  beforeEach(() => {
    log = new EventLog({ store: new MemoryStore(), registry });
  });

  const append = (pending: PendingEvent, taskId: string) =>
    log.append(pending, { origin: "test", taskId });

  test("folds live events from the log tail once started", async () => {
    const board = new TaskBoard({ log });
    await board.start();

    await append(
      taskEvents.TaskDispatched.create({
        taskId: "t-1",
        taskType: "rebase",
        input: { repo: "web" },
      }),
      "t-1",
    );
    await append(taskEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
    await tick();

    expect(board.get("t-1")!.status).toBe("running");
    board.stop();
  });

  test("replaying history matches following the same events live", async () => {
    const live = new TaskBoard({ log });
    await live.start();

    await append(
      taskEvents.TaskDispatched.create({
        taskId: "t-1",
        taskType: "rebase",
        input: { repo: "web" },
      }),
      "t-1",
    );
    await append(
      taskEvents.TaskDispatched.create({
        taskId: "t-2",
        taskType: "lint",
        input: { repo: "api" },
      }),
      "t-2",
    );
    await append(taskEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
    await append(
      taskEvents.TaskSucceeded.create({ taskId: "t-1", data: { ok: true } }),
      "t-1",
    );
    await tick();

    const replayed = new TaskBoard({ log });
    await replayed.start();

    expect(replayed.all()).toEqual(live.all());
    expect(replayed.get("t-1")!.status).toBe("succeeded");
    expect(replayed.get("t-2")!.status).toBe("pending");
    live.stop();
    replayed.stop();
  });

  test("an event committed mid-replay is reflected, not lost", async () => {
    const store = new GatedStore();
    const gatedLog = new EventLog({ store, registry });
    const gatedAppend = (pending: PendingEvent, taskId: string) =>
      gatedLog.append(pending, { origin: "test", taskId });

    await gatedAppend(
      taskEvents.TaskDispatched.create({
        taskId: "t-1",
        taskType: "rebase",
        input: { repo: "web" },
      }),
      "t-1",
    );

    // Pause the replay before it yields, commit a lifecycle event into that
    // window, then release — the boot-to-live handover must reflect it.
    let release!: () => void;
    store.gate = new Promise<void>((resolve) => (release = resolve));

    const board = new TaskBoard({ log: gatedLog });
    const startPromise = board.start();
    await gatedAppend(taskEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
    release();
    await startPromise;
    await tick();

    expect(board.get("t-1")!.status).toBe("running");
    board.stop();
  });
});

describe("TaskBoard queries", () => {
  let board: TaskBoard;

  beforeEach(async () => {
    const log = new EventLog({ store: new MemoryStore(), registry });
    const dispatch = (taskId: string, taskType: string, input: Record<string, unknown>) =>
      log.append(taskEvents.TaskDispatched.create({ taskId, taskType, input }), {
        origin: "test",
        taskId,
      });
    await dispatch("t-1", "rebase", { owner: "acme", repo: "web" });
    await dispatch("t-2", "lint", { owner: "acme", repo: "api" });
    await dispatch("t-3", "rebase", { owner: "acme", repo: "web" });
    await dispatch("t-4", "tick", {}); // no repo field

    board = new TaskBoard({ log });
    await board.start();
  });

  afterEach(() => {
    board.stop();
  });

  test("FIFO ordering by dispatch position", () => {
    expect(board.query().map((t) => t.taskId)).toEqual(["t-1", "t-2", "t-3", "t-4"]);
    // FIFO selection: the first match is the oldest.
    expect(board.query({ taskType: "rebase" })[0]!.taskId).toBe("t-1");
  });

  test("filters by taskType", () => {
    expect(board.query({ taskType: "rebase" }).map((t) => t.taskId)).toEqual([
      "t-1",
      "t-3",
    ]);
  });

  test("strict field filter requires the field to match", () => {
    expect(
      board.query({ fields: { repo: "web" } }).map((t) => t.taskId),
    ).toEqual(["t-1", "t-3"]);
    // t-4 has no repo field, so it is excluded in strict mode.
    expect(board.query({ fields: { repo: "web" } }).some((t) => t.taskId === "t-4")).toBe(
      false,
    );
  });

  test("lenient field filter includes tasks that don't declare the field", () => {
    const ids = board
      .query({ fields: { repo: "web" }, mode: "lenient" })
      .map((t) => t.taskId);
    // t-1 and t-3 match on value; t-4 lacks the field so it matches; t-2
    // declares repo:"api" (a different value) so it is excluded.
    expect(ids).toEqual(["t-1", "t-3", "t-4"]);
  });
});
