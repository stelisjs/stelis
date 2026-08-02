import { afterEach, beforeEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { buildEventRegistry, event, type Envelope } from "../../event-store/event.js";
import { EventLog } from "../../event-store/event-log.js";
import {
  bindTasks,
  buildTaskRegistry,
  installRuntime,
  uninstallRuntime,
  type DispatchResult,
  type TaskTypeRegistry,
} from "../runtime.js";
import { taskLifecycleEvents, TaskDispatched } from "../../orchidEvents.js";
import { askTask, ASK_TASK_TYPE } from "../../orchidTasks.js";
import { TaskBoard } from "../../tasks/task-board.js";
import { task, type TaskDef } from "../../tasks/task.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";

const Rebased = event("Rebased", z.object({ ok: z.boolean() }));
const Failed = event("Failed", z.object({ reason: z.string() }));

const rebase = task({
  input: z.object({ owner: z.string(), repo: z.string() }),
  onSuccess: Rebased,
  onFail: Failed,
  prompt: ({ input }) => `Rebase ${input.owner}/${input.repo}.`,
});

// Deliberately left out of the registry below.
const unregistered = task({
  input: z.object({ n: z.number() }),
  onSuccess: Rebased,
  onFail: Failed,
  prompt: () => "unregistered",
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
    log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(taskLifecycleEvents),
    });
    board = new TaskBoard({ log });
    await board.start();
    installRuntime({ log, registry });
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

describe("buildTaskRegistry", () => {
  test("resolves a config task in both directions", () => {
    const taskRegistry = buildTaskRegistry({ rebase });
    expect(taskRegistry.taskTypeOf(rebase)).toBe("rebase");
    expect(taskRegistry.taskDefOf("rebase")).toBe(rebase);
  });

  test("resolves the ask task without the user declaring it", () => {
    const taskRegistry = buildTaskRegistry({ rebase });
    expect(taskRegistry.taskDefOf(ASK_TASK_TYPE)).toBe(askTask);
    expect(taskRegistry.taskTypeOf(askTask)).toBe(ASK_TASK_TYPE);
    // Also with a config that declares no tasks at all.
    expect(buildTaskRegistry().taskDefOf(ASK_TASK_TYPE)).toBe(askTask);
  });

  test("a task type in the reserved namespace is rejected", () => {
    expect(() => buildTaskRegistry({ [ASK_TASK_TYPE]: rebase })).toThrow(/reserved/);
    expect(() => buildTaskRegistry({ "orchid.mine": rebase })).toThrow(/reserved/);
  });

  test("a config key for a reserved definition does not become its task type", () => {
    const taskRegistry = buildTaskRegistry({ myAsk: askTask });
    expect(taskRegistry.taskTypeOf(askTask)).toBe(ASK_TASK_TYPE);
  });
});
