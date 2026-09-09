// Real PTYs against real commands: integration for the processes a step spawns,
// not for any store. The step log and the outcome wait are fakes, driven by hand,
// so a test settles a report at the exact moment it wants one.

import { afterEach, describe, expect, test } from "vitest";
import { z } from "zod";
import { WORKFLOW_STEP_TASK_TYPE } from "../../stelisTasks.js";
import type { TaskState } from "../../tasks/task-fold.js";
import type { TaskOutcome, WaitOptions, WaitResult } from "../../tasks/task-service.js";
import type { DispatchMetadata } from "../../tasks/task.js";
import type { StepRun } from "../../tasks/workflow.js";
import {
  stepOrigin,
  WorkflowStepHost,
  type WorkflowStepLog,
} from "../workflow-step-host.js";

const STELIS_URL = "http://localhost:4242";

const LINEAGE: DispatchMetadata = {
  origin: "workflow:issueFlow",
  workflowId: "w-1",
  causationId: "trigger-1",
  correlationId: "corr-1",
};

// Settles outcomes the way the task service would: a completion wakes its
// waiters, and a second completion of the same task throws.
class FakeStepLog implements WorkflowStepLog {
  readonly dispatches: { taskId: string; input: Record<string, unknown> }[] = [];
  readonly claims: string[] = [];
  readonly outcomes = new Map<string, TaskOutcome>();
  readonly #waiters = new Map<string, Set<(outcome: TaskOutcome) => void>>();
  failClaims = false;

  dispatched(
    step: {
      taskId: string;
      input: { workflow: string; command: string; cwd?: string; reopen?: string };
    },
  ): Promise<void> {
    this.dispatches.push({ taskId: step.taskId, input: { ...step.input } });
    return Promise.resolve();
  }

  claimed(taskId: string): Promise<void> {
    if (this.failClaims) return Promise.reject(new Error("log is down"));
    this.claims.push(taskId);
    return Promise.resolve();
  }

  succeeded(taskId: string, data: Record<string, unknown>): Promise<void> {
    return this.settle(taskId, { status: "succeeded", data });
  }

  failed(taskId: string, data: Record<string, unknown>): Promise<void> {
    return this.settle(taskId, { status: "failed", data });
  }

  settle(taskId: string, outcome: TaskOutcome): Promise<void> {
    if (this.outcomes.has(taskId)) {
      return Promise.reject(new Error(`Task "${taskId}" is already terminal.`));
    }
    this.outcomes.set(taskId, outcome);
    for (const waiter of this.#waiters.get(taskId) ?? []) waiter(outcome);
    this.#waiters.delete(taskId);
    return Promise.resolve();
  }

  wait(taskId: string, options: WaitOptions = {}): Promise<WaitResult> {
    const settled = this.outcomes.get(taskId);
    if (settled !== undefined) return Promise.resolve(settled);
    return new Promise<WaitResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiters = this.#waiters.get(taskId) ?? new Set();
      this.#waiters.set(taskId, waiters);
      const waiter = (outcome: TaskOutcome) => {
        if (timer !== undefined) clearTimeout(timer);
        resolve(outcome);
      };
      waiters.add(waiter);
      options.signal?.addEventListener(
        "abort",
        () => {
          waiters.delete(waiter);
          if (timer !== undefined) clearTimeout(timer);
          reject(new Error("aborted"));
        },
        { once: true },
      );
      if (options.timeoutMs !== undefined) {
        timer = setTimeout(() => {
          waiters.delete(waiter);
          resolve({ status: "timeout" });
        }, options.timeoutMs);
      }
    });
  }
}

function stranded(taskId: string, status: TaskState["status"], claimedBy?: string): TaskState {
  return {
    taskId,
    taskType: WORKFLOW_STEP_TASK_TYPE,
    input: { workflow: "issueFlow", command: "sleep 60" },
    correlationId: "corr",
    dispatchedAt: new Date(),
    dispatchPosition: 1,
    status,
    claimedBy,
  };
}

describe("WorkflowStepHost", () => {
  let host: WorkflowStepHost | undefined;
  let stepLog: FakeStepLog;
  let output: Map<string, string>;
  // Mutable, so a test can settle a task on the board after its run.
  let boardTasks: TaskState[];

  async function startHost(options: {
    boardTasks?: TaskState[];
    reportGraceMs?: number;
    completionGraceMs?: number;
  } = {}): Promise<WorkflowStepHost> {
    stepLog = new FakeStepLog();
    output = new Map();
    boardTasks = options.boardTasks ?? [];
    host = new WorkflowStepHost({
      projectRoot: process.cwd(),
      taskBoard: {
        get: (taskId) => boardTasks.find((task) => task.taskId === taskId),
        all: () => boardTasks,
      },
      stepLog,
      waitForOutcome: (taskId, waitOptions) => stepLog.wait(taskId, waitOptions),
      schemas: new Map(),
      recordOutput: (taskId, chunk) =>
        output.set(taskId, (output.get(taskId) ?? "") + chunk),
      reportGraceMs: options.reportGraceMs ?? 300,
      completionGraceMs: options.completionGraceMs ?? 300,
      killTimeoutMs: 1_000,
    });
    await host.start(STELIS_URL);
    return host;
  }

  function step(overrides: Partial<StepRun> = {}): StepRun {
    return {
      workflowId: "w-1",
      workflow: "issueFlow",
      command: "true",
      lineage: LINEAGE,
      ...overrides,
    };
  }

  afterEach(async () => {
    await host?.stop();
    host = undefined;
  });

  test("an exit-code step omits absent optional input and succeeds on 0", async () => {
    const running = await startHost();
    const { taskId, outcome } = await running.run(step({ command: "true" }));

    expect(outcome).toEqual({ status: "succeeded", data: { exitCode: 0 } });
    expect(stepLog.dispatches).toEqual([
      { taskId, input: { workflow: "issueFlow", command: "true" } },
    ]);
    expect(stepLog.dispatches[0]).not.toHaveProperty("input.cwd");
    expect(stepLog.dispatches[0]).not.toHaveProperty("input.reopen");
    expect(stepLog.claims).toEqual([taskId]);
    expect(stepLog.outcomes.get(taskId)).toEqual(outcome);
  });

  test("an exit-code step fails on anything else", async () => {
    const running = await startHost();
    const { outcome } = await running.run(step({ command: "exit 3" }));
    expect(outcome).toEqual({ status: "failed", data: { exitCode: 3 } });
  });

  test("the spawned command sees the stelis env and the step's claim origin", async () => {
    const running = await startHost();
    const { taskId } = await running.run(
      step({ command: 'echo "URL=$STELIS_URL ID=$STELIS_TASK_ID BY=$STELIS_CLAIM_ORIGIN CORR=$STELIS_CORRELATION_ID"' }),
    );

    const written = output.get(taskId) ?? "";
    expect(written).toContain(`URL=${STELIS_URL}`);
    expect(written).toContain(`ID=${taskId}`);
    expect(written).toContain(`BY=${stepOrigin(taskId)}`);
    expect(written).toContain("CORR=corr-1");
  });

  test("command functions are resolved with the minted task id before dispatch", async () => {
    const running = await startHost();
    const { taskId } = await running.run(
      step({
        command: ({ taskId: id }) => `echo ${id}`,
        reopen: ({ taskId: id }) => `echo resume-${id}`,
      }),
    );
    expect(stepLog.dispatches[0]?.input).toMatchObject({
      command: `echo ${taskId}`,
      reopen: `echo resume-${taskId}`,
    });
  });

  test("a result step resolves with the outcome the process reports, then ends the PTY", async () => {
    const running = await startHost({ completionGraceMs: 100 });
    let dispatched: string | undefined;
    const run = running.run(
      step({ command: "sleep 60", result: z.object({ plan: z.string() }) }),
      { onDispatched: (id) => (dispatched = id) },
    );
    await new Promise((resolve) => setTimeout(resolve, 200));
    await stepLog.settle(dispatched!, { status: "succeeded", data: { plan: "the plan" } });

    const { outcome } = await run;
    expect(outcome).toEqual({ status: "succeeded", data: { plan: "the plan" } });
    // Ended after the completion grace rather than holding its terminal.
    await expect
      .poll(() => output.get(dispatched!) ?? "", { timeout: 5_000 })
      .toContain("[exited: 143]");
  });

  test("a result step that exits without reporting fails after the grace", async () => {
    const running = await startHost({ reportGraceMs: 200 });
    const { taskId, outcome } = await running.run(
      step({ command: "exit 0", result: z.object({ plan: z.string() }) }),
    );

    expect(outcome.status).toBe("failed");
    expect(outcome.data).toEqual({
      exitCode: 0,
      reason: "The step exited with code 0 without reporting an outcome.",
    });
    expect(stepLog.outcomes.get(taskId)).toEqual(outcome);
  });

  test("a report that lands within the grace after exit wins", async () => {
    const running = await startHost({ reportGraceMs: 2_000 });
    let dispatched: string | undefined;
    const run = running.run(
      step({ command: "exit 0", result: z.object({ plan: z.string() }) }),
      { onDispatched: (id) => (dispatched = id) },
    );
    await expect
      .poll(() => (output.get(dispatched!) ?? "").includes("[exited: 0]"), { timeout: 10_000 })
      .toBe(true);
    await stepLog.settle(dispatched!, { status: "succeeded", data: { plan: "late" } });

    const { outcome } = await run;
    expect(outcome).toEqual({ status: "succeeded", data: { plan: "late" } });
  });

  test("a claim that cannot be recorded refuses to spawn and rejects", async () => {
    const running = await startHost();
    stepLog.failClaims = true;
    await expect(running.run(step({ command: "true" }))).rejects.toThrow(
      /could not be claimed/,
    );
    expect(stepLog.outcomes.size).toBe(0);
  });

  test("aborting the run's signal kills the process and fails the step", async () => {
    const running = await startHost();
    const controller = new AbortController();
    const run = running.run(step({ command: "sleep 60" }), { signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 200));
    controller.abort();

    const { outcome } = await run;
    expect(outcome.status).toBe("failed");
    expect(outcome.data["exitCode"]).toBe(143);
  });

  test("stop() terminates a running step and its outcome is recorded", async () => {
    const running = await startHost();
    const run = running.run(step({ command: "sleep 60" }));
    await new Promise((resolve) => setTimeout(resolve, 200));
    await running.stop();

    const { outcome } = await run;
    expect(outcome.status).toBe("failed");
    expect(outcome.data["exitCode"]).toBe(143);
  });

  test("boot sweep fails the steps a previous process left open", async () => {
    await startHost({
      boardTasks: [
        stranded("left-pending", "pending"),
        stranded("left-running", "running", stepOrigin("left-running")),
        stranded("theirs", "running", "other:theirs"),
        { ...stranded("done", "succeeded"), data: {} },
      ],
    });

    expect([...stepLog.outcomes.keys()].sort()).toEqual(["left-pending", "left-running"]);
    expect(stepLog.outcomes.get("left-pending")).toEqual({
      status: "failed",
      data: { reason: "The step did not survive the last `stelis start`." },
    });
  });

  // What `stelis start` calls when the workflows are gone from the config: no PTY
  // is loaded, and a stranded step is still closed.
  test("the sweep closes stranded steps without the host being started", async () => {
    stepLog = new FakeStepLog();
    const tasks = [stranded("left-pending", "pending")];
    const unstarted = new WorkflowStepHost({
      projectRoot: process.cwd(),
      taskBoard: {
        get: (taskId) => tasks.find((task) => task.taskId === taskId),
        all: () => tasks,
      },
      stepLog,
      waitForOutcome: (taskId, options) => stepLog.wait(taskId, options),
      schemas: new Map(),
    });

    await unstarted.sweep();

    expect(stepLog.outcomes.get("left-pending")).toEqual({
      status: "failed",
      data: { reason: "The step did not survive the last `stelis start`." },
    });
  });

  test("reopen runs the step's reopen command in the kept terminal, and reports nothing", async () => {
    const running = await startHost();
    const { taskId } = await running.run(
      step({
        command: "echo first-pass",
        reopen: ({ taskId: id }) => `echo "again-${id}"`,
      }),
    );
    // The run's outcome settled the task, which is what makes it reopenable.
    boardTasks.push(stranded(taskId, "succeeded"));

    expect(running.reopen(taskId)).toBeUndefined();
    await expect
      .poll(() => output.get(taskId) ?? "", { timeout: 5_000 })
      .toContain(`again-${taskId}`);
    // The step's own scrollback stays underneath what the reopen wrote.
    expect(running.scrollback(taskId).join("")).toContain("first-pass");
    // One outcome, from the run; the reopened terminal works nothing.
    expect(stepLog.outcomes.size).toBe(1);
  });

  test("reopen refuses what it cannot open", async () => {
    const running = await startHost();
    const { taskId } = await running.run(step({ command: "true", reopen: "sleep 60" }));
    const plain = (await running.run(step({ command: "true" }))).taskId;

    expect(running.reopen("t-404")).toBe("unknown-task");

    boardTasks.push(stranded(plain, "succeeded"), stranded(taskId, "running"));
    expect(running.reopen(plain)).toBe("not-declared");
    expect(running.reopen(taskId)).toBe("not-finished");

    boardTasks.splice(0, boardTasks.length, stranded(taskId, "succeeded"));
    expect(running.reopen(taskId)).toBeUndefined();
    expect(running.reopen(taskId)).toBe("already-open");
  });

  test("reopen restores a failed run from its recorded command after the terminal was lost", async () => {
    const taskId = "failed-claude";
    const running = await startHost({
      boardTasks: [{
        ...stranded(taskId, "failed"),
        input: {
          workflow: "issueFlow",
          command: "false",
          reopen: `echo resumed-${taskId}`,
        },
      }],
    });

    expect(running.snapshot()).toEqual([]);
    expect(running.reopen(taskId)).toBeUndefined();
    await expect.poll(() => output.get(taskId) ?? "", { timeout: 5_000 })
      .toContain(`resumed-${taskId}`);
  });

  test("the snapshot flags the runs holding a reopen command", async () => {
    const running = await startHost();
    const { taskId } = await running.run(step({ command: "true", reopen: "echo again" }));
    const plain = (await running.run(step({ command: "true" }))).taskId;

    const byId = new Map(running.snapshot().map((health) => [health.taskId, health]));
    expect(byId.get(taskId)?.reopenable).toBe(true);
    expect(byId.get(plain)?.reopenable).toBeUndefined();
  });

  test("the terminal surface serves the step's scrollback", async () => {
    const running = await startHost();
    const { taskId } = await running.run(step({ command: "echo hello-terminal" }));
    expect(running.has(taskId)).toBe(true);
    expect(running.scrollback(taskId).join("")).toContain("hello-terminal");
    const health = running.snapshot().find((s) => s.taskId === taskId)!;
    expect(health.taskType).toBe(WORKFLOW_STEP_TASK_TYPE);
    expect(health.status).toBe("exited");
    expect(health.exitCode).toBe(0);
  });
});
