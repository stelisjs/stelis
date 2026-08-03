import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { buildEventRegistry, type Envelope, type PendingEvent } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { DEFAULT_STREAM } from "../../event-store/event-store.js";
import type { ReadOptions, StoredEventRow } from "../../event-store/event-store.js";
import {
  AskAbandoned,
  AskAnswered,
  taskLifecycleEvents,
  TASK_LIFECYCLE_EVENT_TYPES,
} from "../../orchidEvents.js";
import { ASK_TASK_TYPE } from "../../orchidTasks.js";
import { foldTask, TaskBoard, type TaskMap } from "../task-board.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";

const registry = buildEventRegistry(taskLifecycleEvents);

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
    taskLifecycleEvents.TaskDispatched.create({
      taskId,
      taskType: "rebase",
      input: {
        owner: "acme",
        repo: "web",
        branch: "feat",
        prompt: "rebase please",
      },
    }),
    overrides,
  );

// Folds a sequence from empty state.
function fold(events: Envelope[], warn?: (m: string) => void): TaskMap {
  return events.reduce((state, e) => foldTask(state, e, warn), new Map() as TaskMap);
}

describe("foldTask lifecycle", () => {
  test("full happy path Dispatched -> Claimed -> Succeeded", () => {
    const events = [
      dispatch("t-1", { pipelineId: "p1" }),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), {
        origin: "launch:worker",
      }),
      enveloped(
        taskLifecycleEvents.TaskSucceeded.create({ taskId: "t-1", data: { summary: "done" } }),
      ),
    ];

    const task = fold(events).get("t-1")!;
    expect(task.status).toBe("succeeded");
    expect(task.claimedBy).toBe("launch:worker");
    expect(task.taskType).toBe("rebase");
    expect(task.input).toEqual({
      owner: "acme",
      repo: "web",
      branch: "feat",
      prompt: "rebase please",
    });
    expect(task.pipelineId).toBe("p1");
    expect(task.correlationId).toBe("corr-1");
    expect(task.dispatchedAt).toEqual(new Date(1000));
    expect(task.dispatchPosition).toBe(1);
    expect(task.data).toEqual({ summary: "done" });
  });

  test("an ask task folds like any other task", () => {
    const events = [
      enveloped(
        taskLifecycleEvents.TaskDispatched.create({
          taskId: "ask-1",
          taskType: ASK_TASK_TYPE,
          input: { parentTaskId: "t-1", questions: { base: "which base?" } },
        }),
      ),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "ask-1" })),
      enveloped(
        taskLifecycleEvents.TaskSucceeded.create({
          taskId: "ask-1",
          data: { answers: { base: "origin/main" } },
        }),
      ),
    ];

    expect(fold(events.slice(0, 2)).get("ask-1")!.status).toBe("running");
    const ask = fold(events).get("ask-1")!;
    expect(ask.taskType).toBe(ASK_TASK_TYPE);
    expect(ask.status).toBe("succeeded");
    expect(ask.data).toEqual({ answers: { base: "origin/main" } });
  });

  test("an ask's outcome events are not lifecycle events, so the board ignores them", () => {
    expect(TASK_LIFECYCLE_EVENT_TYPES).not.toContain(AskAnswered.name);
    expect(TASK_LIFECYCLE_EVENT_TYPES).not.toContain(AskAbandoned.name);

    const warn = vi.fn();
    const state = fold([dispatch("t-1")]);
    const answered = enveloped(
      AskAnswered.create({ parentTaskId: "t-1", answers: { base: "origin/main" } }),
    );
    expect(foldTask(state, answered, warn)).toBe(state);
    expect(warn).not.toHaveBeenCalled();
  });

  test("success from pending (never claimed) works", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskSucceeded.create({ taskId: "t-1", data: {} })),
    ]).get("t-1")!;
    expect(task.status).toBe("succeeded");
  });

  test("failure from running records the terminal data", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" })),
      enveloped(taskLifecycleEvents.TaskFailed.create({ taskId: "t-1", data: { reason: "x" } })),
    ]).get("t-1")!;
    expect(task.status).toBe("failed");
    expect(task.data).toEqual({ reason: "x" });
  });

  test("a release puts a running task back to pending and forgets the claim", () => {
    const claimed = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), {
        origin: "session:t-1",
      }),
    ]);
    expect(claimed.get("t-1")!.claimedBy).toBe("session:t-1");

    const task = foldTask(
      claimed,
      enveloped(
        taskLifecycleEvents.TaskReleased.create({ taskId: "t-1", reason: "session died" }),
      ),
    ).get("t-1")!;
    expect(task.status).toBe("pending");
    expect(task.claimedBy).toBeUndefined();
    // Released is not failed: nothing was reported, so there is no outcome data.
    expect(task.data).toBeUndefined();
  });

  test("a released task can be claimed again", () => {
    const task = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), {
        origin: "session:t-1",
      }),
      enveloped(taskLifecycleEvents.TaskReleased.create({ taskId: "t-1", reason: "crashed" })),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), {
        origin: "launch:worker",
      }),
    ]).get("t-1")!;
    expect(task.status).toBe("running");
    expect(task.claimedBy).toBe("launch:worker");
  });

  test("a release of a task that is not running is ignored", () => {
    const warn = vi.fn();
    const state = fold([dispatch("t-1")]);
    const after = foldTask(
      state,
      enveloped(taskLifecycleEvents.TaskReleased.create({ taskId: "t-1", reason: "x" })),
      warn,
    );
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/not running \(pending\)/));
  });

  test("a release after the task completed is ignored", () => {
    const warn = vi.fn();
    const state = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" })),
      enveloped(taskLifecycleEvents.TaskFailed.create({ taskId: "t-1", data: { reason: "x" } })),
    ]);
    const after = foldTask(
      state,
      enveloped(taskLifecycleEvents.TaskReleased.create({ taskId: "t-1", reason: "late" })),
      warn,
    );
    expect(after).toBe(state);
    expect(after.get("t-1")!.status).toBe("failed");
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already-terminal/));
  });

  test("completion on an already-terminal task leaves state unchanged", () => {
    const warn = vi.fn();
    const first = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskSucceeded.create({ taskId: "t-1", data: { n: 1 } })),
    ]);
    const after = foldTask(
      first,
      enveloped(taskLifecycleEvents.TaskFailed.create({ taskId: "t-1", data: { n: 2 } })),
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
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-99" })),
      warn,
    );
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unknown task "t-99"/));
  });

  test("a claim on an already-running task is ignored", () => {
    const warn = vi.fn();
    const state = fold([
      dispatch("t-1"),
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" })),
    ]);
    const after = foldTask(
      state,
      enveloped(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" })),
      warn,
    );
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/not pending \(running\)/));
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
      taskLifecycleEvents.TaskDispatched.create({
        taskId: "t-1",
        taskType: "rebase",
        input: { repo: "web" },
      }),
      "t-1",
    );
    await append(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
    await tick();

    expect(board.get("t-1")!.status).toBe("running");
    board.stop();
  });

  test("replaying history matches following the same events live", async () => {
    const live = new TaskBoard({ log });
    await live.start();

    await append(
      taskLifecycleEvents.TaskDispatched.create({
        taskId: "t-1",
        taskType: "rebase",
        input: { repo: "web" },
      }),
      "t-1",
    );
    await append(
      taskLifecycleEvents.TaskDispatched.create({
        taskId: "t-2",
        taskType: "lint",
        input: { repo: "api" },
      }),
      "t-2",
    );
    await append(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
    await append(
      taskLifecycleEvents.TaskSucceeded.create({ taskId: "t-1", data: { ok: true } }),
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
      taskLifecycleEvents.TaskDispatched.create({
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
    await gatedAppend(taskLifecycleEvents.TaskClaimed.create({ taskId: "t-1" }), "t-1");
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
      log.append(taskLifecycleEvents.TaskDispatched.create({ taskId, taskType, input }), {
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
