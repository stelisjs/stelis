import { beforeEach, describe, expect, test, vi } from "vitest";
import { buildEventRegistry, type Envelope, type PendingEvent } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import { DEFAULT_STREAM } from "../../event-store/event.js";
import type { ReadOptions, StoredEventRow } from "../../event-store/event-store.js";
import {
  WorkflowStepFailed,
  WorkflowStepSucceeded,
  runLifecycleEvents,
  RUN_LIFECYCLE_EVENT_TYPES,
} from "../../stelisEvents.js";
import { foldRun, RunBoard, type RunMap } from "../run-board.js";
import { MemoryStore, tick } from "../../../test/helpers/memory-store.js";

const registry = buildEventRegistry(runLifecycleEvents);

// Builds an enveloped lifecycle event with a monotonically increasing position.
// `overrides` sets envelope fields the fold reads (workflowId, correlationId,
// timestamp).
let position = 0;
function enveloped(pending: PendingEvent, overrides: Partial<Envelope> = {}): Envelope {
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

const { RunStarted, RunSucceeded, RunFailed } = runLifecycleEvents;

const start = (runId: string, overrides: Partial<Envelope> = {}) =>
  enveloped(
    RunStarted.create({
      runId,
      runType: "stelis.workflow.step",
      input: { workflow: "rebase", command: "git rebase main" },
    }),
    overrides,
  );

// Folds a sequence from empty state.
function fold(events: Envelope[], warn?: (m: string) => void): RunMap {
  return events.reduce((state, e) => foldRun(state, e, warn), new Map() as RunMap);
}

describe("foldRun lifecycle", () => {
  test("a run is running from its start and succeeds with the completion's data", () => {
    const started = fold([start("t-1", { workflowId: "p1" })]);
    expect(started.get("t-1")!.status).toBe("running");

    const run = foldRun(
      started,
      enveloped(RunSucceeded.create({ runId: "t-1", data: { summary: "done" } })),
    ).get("t-1")!;
    expect(run.status).toBe("succeeded");
    expect(run.runType).toBe("stelis.workflow.step");
    expect(run.input).toEqual({ workflow: "rebase", command: "git rebase main" });
    expect(run.workflowId).toBe("p1");
    expect(run.correlationId).toBe("corr-1");
    expect(run.startedAt).toEqual(new Date(1000));
    expect(run.startedPosition).toBe(1);
    expect(run.data).toEqual({ summary: "done" });
  });

  test("a workflow step's outcome events are not lifecycle events, so the board ignores them", () => {
    expect(RUN_LIFECYCLE_EVENT_TYPES).not.toContain(WorkflowStepSucceeded.name);
    expect(RUN_LIFECYCLE_EVENT_TYPES).not.toContain(WorkflowStepFailed.name);

    const warn = vi.fn();
    const state = fold([start("t-1")]);
    const completed = enveloped(WorkflowStepSucceeded.create({ sha: "abc123" }));
    expect(foldRun(state, completed, warn)).toBe(state);
    expect(warn).not.toHaveBeenCalled();
  });

  test("failure records the terminal data", () => {
    const run = fold([
      start("t-1"),
      enveloped(RunFailed.create({ runId: "t-1", data: { reason: "x" } })),
    ]).get("t-1")!;
    expect(run.status).toBe("failed");
    expect(run.data).toEqual({ reason: "x" });
  });

  test("completion on an already-terminal run leaves state unchanged", () => {
    const warn = vi.fn();
    const first = fold([
      start("t-1"),
      enveloped(RunSucceeded.create({ runId: "t-1", data: { n: 1 } })),
    ]);
    const after = foldRun(
      first,
      enveloped(RunFailed.create({ runId: "t-1", data: { n: 2 } })),
      warn,
    );
    expect(after).toBe(first);
    expect(after.get("t-1")!.status).toBe("succeeded");
    expect(after.get("t-1")!.data).toEqual({ n: 1 });
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already-terminal/));
  });
});

describe("foldRun ignores bad events with a warning", () => {
  test("never throws and leaves state unchanged for unknown runs", () => {
    const warn = vi.fn();
    const state = fold([start("t-1")]);
    const after = foldRun(state, enveloped(RunSucceeded.create({ runId: "t-99", data: {} })), warn);
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/unknown run "t-99"/));
  });

  test("a duplicate start is ignored", () => {
    const warn = vi.fn();
    const state = fold([start("t-1")]);
    const after = foldRun(state, start("t-1"), warn);
    expect(after).toBe(state);
    expect(warn).toHaveBeenCalledWith(expect.stringMatching(/already-started/));
  });

  test("non-lifecycle events pass through untouched without warning", () => {
    const warn = vi.fn();
    const state = fold([start("t-1")]);
    const other = enveloped({ type: "SomethingElse", payload: {} });
    const after = foldRun(state, other, warn);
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

describe("RunBoard", () => {
  let log: EventLog;

  beforeEach(() => {
    log = new EventLog({ store: new MemoryStore(), registry });
  });

  const append = (pending: PendingEvent, runId: string) =>
    log.append(pending, { origin: "test", runId });

  const started = (runId: string, runType = "stelis.workflow.step") =>
    RunStarted.create({ runId, runType, input: { command: "true" } });

  test("folds live events from the log tail once started", async () => {
    const board = new RunBoard({ log });
    await board.start();

    await append(started("t-1"), "t-1");
    await tick();

    expect(board.get("t-1")!.status).toBe("running");
    board.stop();
  });

  test("replaying history matches following the same events live", async () => {
    const live = new RunBoard({ log });
    await live.start();

    await append(started("t-1"), "t-1");
    await append(started("t-2", "stelis.bot.session"), "t-2");
    await append(RunSucceeded.create({ runId: "t-1", data: { ok: true } }), "t-1");
    await tick();

    const replayed = new RunBoard({ log });
    await replayed.start();

    expect(replayed.all()).toEqual(live.all());
    expect(replayed.get("t-1")!.status).toBe("succeeded");
    expect(replayed.get("t-2")!.status).toBe("running");
    live.stop();
    replayed.stop();
  });

  test("lists every run in the order they started", async () => {
    await append(started("t-1"), "t-1");
    await append(started("t-2", "stelis.bot.session"), "t-2");
    await append(started("t-3"), "t-3");
    const board = new RunBoard({ log });
    await board.start();

    expect(board.all().map((t) => t.runId)).toEqual(["t-1", "t-2", "t-3"]);
    board.stop();
  });

  test("an event committed mid-replay is reflected, not lost", async () => {
    const store = new GatedStore();
    const gatedLog = new EventLog({ store, registry });
    const gatedAppend = (pending: PendingEvent, runId: string) =>
      gatedLog.append(pending, { origin: "test", runId });

    await gatedAppend(started("t-1"), "t-1");

    // Pause the replay before it yields, commit a lifecycle event into that
    // window, then release. The boot-to-live handover must reflect it.
    let release!: () => void;
    store.gate = new Promise<void>((resolve) => (release = resolve));

    const board = new RunBoard({ log: gatedLog });
    const startPromise = board.start();
    await gatedAppend(RunFailed.create({ runId: "t-1", data: {} }), "t-1");
    release();
    await startPromise;
    await tick();

    expect(board.get("t-1")!.status).toBe("failed");
    board.stop();
  });
});
