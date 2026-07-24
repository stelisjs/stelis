import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../src/event.js";
import { EventLog } from "../../src/event-log.js";
import {
  bindTasks,
  installRuntime,
  uninstallRuntime,
  type DispatchResult,
  type TaskTypeRegistry,
} from "../../src/runtime.js";
import { TaskBoard } from "../../src/task-board.js";
import { taskEvents, TaskDispatched } from "../../src/task-events.js";
import { task, type TaskDef } from "../../src/task.js";
import { MemoryStore } from "../helpers/memory-store.js";

const Rebased = event("Rebased", z.object({ ok: z.boolean() }));
const NeedsInfo = event("NeedsInfo", z.object({ question: z.string() }));
const Failed = event("Failed", z.object({ reason: z.string() }));

const rebase = task({
  input: z.object({ owner: z.string(), repo: z.string() }),
  onSuccess: Rebased,
  onAsk: NeedsInfo,
  onFail: Failed,
});

// Deliberately left out of the registry below.
const unregistered = task({
  input: z.object({ n: z.number() }),
  onSuccess: Rebased,
  onAsk: NeedsInfo,
  onFail: Failed,
});

const taskTypes = new Map<TaskDef, string>([[rebase, "rebase"]]);
const registry: TaskTypeRegistry = { taskTypeOf: (def) => taskTypes.get(def) };

// A direct task call is typed to return `unknown`; at runtime it is the dispatch
// promise. A registry bound via `bindTasks` already types its calls, so this is
// only needed for direct (unbound) calls.
const dispatched = (result: unknown) => result as Promise<DispatchResult>;

describe("dispatch", () => {
  let log: EventLog;
  let board: TaskBoard;

  async function appended(): Promise<Envelope[]> {
    const out: Envelope[] = [];
    for await (const e of log.read()) out.push(e);
    return out;
  }

  beforeEach(async () => {
    log = new EventLog({ store: new MemoryStore(), registry: buildEventRegistry(taskEvents) });
    board = new TaskBoard({ log });
    await board.start();
    installRuntime({ log, taskBoard: board, registry });
  });

  afterEach(() => {
    uninstallRuntime();
    board.stop();
  });

  test("bound dispatch stamps the metadata as lineage", async () => {
    const tasks = bindTasks(
      { rebase },
      {
        pipelineId: "p-1",
        correlationId: "c-1",
        causationId: "cause-1",
        origin: "pipeline:finishBranch",
      },
    );

    const result = await tasks.rebase({ owner: "acme", repo: "web" });

    const [event] = await appended();
    expect(TaskDispatched.is(event!)).toBe(true);
    expect(event!.payload).toEqual({
      taskId: result.taskId,
      taskType: "rebase",
      input: { owner: "acme", repo: "web" },
    });
    expect(event!.taskId).toBe(result.taskId);
    expect(event!.pipelineId).toBe("p-1");
    expect(event!.correlationId).toBe("c-1");
    expect(event!.causationId).toBe("cause-1");
    expect(event!.origin).toBe("pipeline:finishBranch");
  });

  test("unbound dispatch is a root event with no pipelineId", async () => {
    const result = await dispatched(rebase({ owner: "acme", repo: "web" }));
    expect(result.taskId).toBeTruthy();

    const [event] = await appended();
    expect(event!.taskId).toBe(result.taskId);
    expect(event!.pipelineId).toBeUndefined();
    expect(event!.causationId).toBeUndefined();
    // A root event starts its own story: correlationId defaults to its own id.
    expect(event!.correlationId).toBe(event!.id);
    expect(event!.origin).toBe("cli");
  });

  test("allocates a distinct id per dispatch, including for dispatches racing in the same tick", async () => {
    const results = await Promise.all([
      dispatched(rebase({ owner: "acme", repo: "web" })),
      dispatched(rebase({ owner: "acme", repo: "api" })),
      dispatched(rebase({ owner: "acme", repo: "db" })),
    ]);

    const ids = results.map((r) => r.taskId);
    expect(new Set(ids).size).toBe(3);
    expect(await appended()).toHaveLength(3);
  });

  test("invalid input rejects before anything is appended", async () => {
    // The schema parse in the task's callable throws synchronously, before the
    // dispatch that would append.
    expect(() => rebase({ owner: "acme" } as never)).toThrow(z.ZodError);
    expect(await appended()).toHaveLength(0);
  });

  test("dispatching an unregistered task rejects with an actionable error", async () => {
    await expect(dispatched(unregistered({ n: 1 }))).rejects.toThrow(/config\.tasks/);
    expect(await appended()).toHaveLength(0);
  });

  test("a bound dispatch with no runtime installed throws", () => {
    uninstallRuntime();
    const tasks = bindTasks({ rebase }, { origin: "pipeline:x", pipelineId: "p-1" });
    expect(() => tasks.rebase({ owner: "acme", repo: "web" })).toThrow(/no orchid runtime/);
  });
});
