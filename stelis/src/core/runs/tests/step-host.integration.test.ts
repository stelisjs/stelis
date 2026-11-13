import { afterEach, describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { STEP_RUN_TYPE } from "../../system/stelis-runs.js";
import type { RunState } from "../run-fold.js";
import type { RunOutcome, WaitOptions, WaitResult } from "../run-service.js";
import type { ProcessHost } from "../ports.js";
import { StepCancelled, type Lineage, type StepRun } from "../reaction.js";
import { StepHost, type StepLog } from "../step-host.js";
import { PtyProcessHost } from "../../../adapters/pty/pty-process-host.js";
import { plainText } from "../../../shared/plain-text.js";

const STELIS_URL = "http://localhost:4242";

const LINEAGE: Lineage = {
  origin: "handler:ImplementIssue",
  causationId: "c-1",
  correlationId: "corr-1",
};

class FakeStepLog implements StepLog {
  readonly starts: { runId: string; tags: Record<string, unknown> }[] = [];
  readonly outcomes = new Map<string, RunOutcome>();
  readonly #waiters = new Map<string, Set<(outcome: RunOutcome) => void>>();
  failStarts = false;

  started(step: { runId: string; tags: Record<string, unknown> }): Promise<void> {
    if (this.failStarts) {
      return Promise.reject(new Error("log is down"));
    }
    this.starts.push({ runId: step.runId, tags: { ...step.tags } });
    return Promise.resolve();
  }

  readonly exits: { runId: string; exitCode: number }[] = [];

  exited(step: { runId: string; exitCode: number }): Promise<void> {
    this.exits.push({ ...step });
    return Promise.resolve();
  }

  succeeded(runId: string, data: Record<string, unknown>): Promise<void> {
    return this.settle(runId, { status: "succeeded", data });
  }

  failed(runId: string, data: Record<string, unknown>): Promise<void> {
    return this.settle(runId, { status: "failed", data });
  }

  settle(runId: string, outcome: RunOutcome): Promise<void> {
    if (this.outcomes.has(runId)) {
      return Promise.reject(new Error(`Run "${runId}" is already terminal.`));
    }
    this.outcomes.set(runId, outcome);
    for (const waiter of this.#waiters.get(runId) ?? []) {
      waiter(outcome);
    }
    this.#waiters.delete(runId);
    return Promise.resolve();
  }

  wait(runId: string, options: WaitOptions = {}): Promise<WaitResult> {
    const settled = this.outcomes.get(runId);
    if (settled !== undefined) {
      return Promise.resolve(settled);
    }
    return new Promise<WaitResult>((resolve, reject) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const waiters = this.#waiters.get(runId) ?? new Set();
      this.#waiters.set(runId, waiters);
      const waiter = (outcome: RunOutcome) => {
        if (timer !== undefined) {
          clearTimeout(timer);
        }
        resolve(outcome);
      };
      waiters.add(waiter);
      options.signal?.addEventListener(
        "abort",
        () => {
          waiters.delete(waiter);
          if (timer !== undefined) {
            clearTimeout(timer);
          }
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

function stranded(runId: string, status: RunState["status"], runType = STEP_RUN_TYPE): RunState {
  return {
    runId,
    runType,
    tags: { commandId: "c-1", handler: "ImplementIssue", command: "sleep 60" },
    correlationId: "corr",
    startedAt: new Date(),
    startedPosition: 1,
    status,
  };
}

describe("StepHost", () => {
  let host: StepHost | undefined;
  let stepLog: FakeStepLog;
  let output: Map<string, string>;
  let schemas: Map<string, z.ZodObject>;
  let boardRuns: RunState[];

  async function startHost(
    options: {
      boardRuns?: RunState[];
      reportGraceMs?: number;
      completionGraceMs?: number;
      maxFinishedRuns?: number;
      processes?: ProcessHost;
    } = {},
  ): Promise<StepHost> {
    stepLog = new FakeStepLog();
    output = new Map();
    schemas = new Map();
    boardRuns = options.boardRuns ?? [];
    host = new StepHost({
      processes:
        options.processes ??
        new PtyProcessHost({ projectRoot: process.cwd(), configKey: "handlers" }),
      runBoard: {
        get: (runId) => boardRuns.find((run) => run.runId === runId),
        all: () => boardRuns,
      },
      stepLog,
      waitForOutcome: (runId, waitOptions) => stepLog.wait(runId, waitOptions),
      schemas,
      recordOutput: (runId, chunk) => output.set(runId, (output.get(runId) ?? "") + chunk),
      reportGraceMs: options.reportGraceMs ?? 300,
      completionGraceMs: options.completionGraceMs ?? 300,
      killTimeoutMs: 1_000,
      maxFinishedRuns: options.maxFinishedRuns,
    });
    await host.start(STELIS_URL);
    return host;
  }

  function step(overrides: Partial<StepRun> = {}): StepRun {
    return {
      commandId: "c-1",
      handler: "ImplementIssue",
      command: "true",
      lineage: LINEAGE,
      ...overrides,
    };
  }

  afterEach(async () => {
    await host?.stop();
    host = undefined;
  });

  test("an exit-code step omits absent optional tags and succeeds on 0", async () => {
    const running = await startHost();
    const { runId, outcome } = await running.run(step({ command: "true" }));

    expect(outcome).toEqual({ status: "succeeded", data: { exitCode: 0 } });
    expect(stepLog.starts).toEqual([
      { runId, tags: { commandId: "c-1", handler: "ImplementIssue", command: "true" } },
    ]);
    expect(stepLog.starts[0]).not.toHaveProperty("tags.cwd");
    expect(stepLog.starts[0]).not.toHaveProperty("tags.reopen");
    expect(stepLog.outcomes.get(runId)).toEqual(outcome);
  });

  test("the step's tags are recorded beside the command, which keeps its own keys", async () => {
    const running = await startHost();
    const { runId } = await running.run(
      step({
        command: "true",
        tags: ({ runId }) => ({ issueNum: 7, sessionId: runId, command: "not this" }),
      }),
    );

    expect(stepLog.starts).toEqual([
      {
        runId,
        tags: {
          issueNum: 7,
          sessionId: runId,
          commandId: "c-1",
          handler: "ImplementIssue",
          command: "true",
        },
      },
    ]);
  });

  test("the process's exit is recorded as StepExited before the outcome", async () => {
    const running = await startHost();
    const order: string[] = [];
    const exited = stepLog.exited.bind(stepLog);
    stepLog.exited = (step) => {
      order.push(`exited ${step.exitCode}`);
      return exited(step);
    };
    const settle = stepLog.settle.bind(stepLog);
    stepLog.settle = (runId, outcome) => {
      order.push(outcome.status);
      return settle(runId, outcome);
    };

    const { runId } = await running.run(step({ command: "exit 3" }));

    expect(stepLog.exits).toEqual([{ runId, exitCode: 3 }]);
    expect(order).toEqual(["exited 3", "failed"]);
  });

  test("an exit-code step fails on anything else", async () => {
    const running = await startHost();
    const { outcome } = await running.run(step({ command: "exit 3" }));
    expect(outcome).toEqual({ status: "failed", data: { exitCode: 3 } });
  });

  test("an exit-code step resolves with its terminal output as plain text", async () => {
    const running = await startHost();
    const { output } = await running.run(
      step({ command: "printf '\\033[31mred\\033[0m line\\n'; echo second; exit 2" }),
    );
    expect(output).toContain("red line\nsecond\n");
    expect(output).not.toContain("\x1b");
  });

  test("the output keeps only the end of a long run", async () => {
    const running = await startHost();
    const { output } = await running.run(
      step({
        command:
          "i=0; while [ $i -lt 6000 ]; do echo \"line $i $(printf '%080d' 0)\"; i=$((i+1)); done",
      }),
    );
    expect(new TextEncoder().encode(output).byteLength).toBeLessThanOrEqual(256 * 1024);
    expect(output).toContain("line 5999 ");
    expect(output).not.toContain("line 0 ");
  });

  test("a step that cannot start resolves with code 1 and the reason as its output", async () => {
    const running = await startHost({
      processes: {
        spawn: () => {
          throw new Error("no shell");
        },
      },
    });
    const { runId, outcome, output } = await running.run(step({ command: "true" }));
    expect(output).toBe("The step could not start: no shell");
    expect(outcome).toEqual({ status: "failed", data: { exitCode: 1, reason: output } });
    expect(stepLog.outcomes.get(runId)).toEqual(outcome);
  });

  test("the spawned command sees the stelis env", async () => {
    const running = await startHost();
    const { runId } = await running.run(
      step({
        command: 'echo "URL=$STELIS_URL ID=$STELIS_RUN_ID CORR=$STELIS_CORRELATION_ID"',
      }),
    );

    const written = output.get(runId) ?? "";
    expect(plainText(written).split("\n", 1)[0]).toBe(
      '[stelis] ImplementIssue (c-1) step: echo "URL=$STELIS_URL ID=$STELIS_RUN_ID CORR=$STELIS_CORRELATION_ID"',
    );
    expect(written).toContain(`URL=${STELIS_URL}`);
    expect(written).toContain(`ID=${runId}`);
    expect(written).toContain("CORR=corr-1");
  });

  test("command functions are resolved with the minted run id before the start", async () => {
    const running = await startHost();
    const { runId } = await running.run(
      step({
        command: ({ runId: id }) => `echo ${id}`,
        reopen: ({ runId: id }) => `echo resume-${id}`,
      }),
    );
    expect(stepLog.starts[0]?.tags).toMatchObject({
      command: `echo ${runId}`,
      reopen: `echo resume-${runId}`,
    });
  });

  test("awaits command and reopen functions in order before the start or spawn", async () => {
    const running = await startHost();
    const command = deferred<string>();
    const reopen = deferred<string>();
    let commandRunId: string | undefined;
    let reopenRunId: string | undefined;
    const run = running.run(
      step({
        command: async ({ runId }) => {
          commandRunId = runId;
          return await command.promise;
        },
        reopen: async ({ runId }) => {
          reopenRunId = runId;
          return await reopen.promise;
        },
      }),
    );

    await expect.poll(() => commandRunId).toBeDefined();
    expect(reopenRunId).toBeUndefined();
    expect(stepLog.starts).toEqual([]);
    expect(running.snapshot()).toEqual([]);

    command.resolve(`echo command-${commandRunId}`);
    await expect.poll(() => reopenRunId).toBeDefined();
    expect(reopenRunId).toBe(commandRunId);
    expect(stepLog.starts).toEqual([]);
    expect(running.snapshot()).toEqual([]);

    reopen.resolve(`echo reopen-${reopenRunId}`);
    const { runId } = await run;
    expect(runId).toBe(commandRunId);
    expect(stepLog.starts[0]).toEqual({
      runId,
      tags: {
        commandId: "c-1",
        handler: "ImplementIssue",
        command: `echo command-${runId}`,
        reopen: `echo reopen-${runId}`,
      },
    });
    expect(output.get(runId)).toContain(`command-${runId}`);
  });

  test("a rejected callback creates no step and releases its result schema", async () => {
    const running = await startHost();
    await expect(
      running.run(
        step({
          command: () => "true",
          reopen: async () => await Promise.reject(new Error("cannot prepare reopen")),
          result: z.object({ plan: z.string() }),
        }),
      ),
    ).rejects.toThrow("cannot prepare reopen");

    expect(stepLog.starts).toEqual([]);
    expect(running.snapshot()).toEqual([]);
    expect(output.size).toBe(0);
    expect(schemas.size).toBe(0);
  });

  test("cancellation during preparation ignores a later callback rejection", async () => {
    const running = await startHost();
    const controller = new AbortController();
    const command = deferred<string>();
    let preparing = false;
    const run = running.run(
      step({
        command: async () => {
          preparing = true;
          return await command.promise;
        },
      }),
      { signal: controller.signal },
    );
    const rejected = run.catch((error: unknown) => error);
    await expect.poll(() => preparing).toBe(true);

    controller.abort();
    const error = await rejected;
    expect(error).toBeInstanceOf(StepCancelled);
    expect((error as Error).message).toMatch(/cancelled before it started/);
    command.reject(new Error("late rejection"));
    await new Promise((resolve) => setImmediate(resolve));

    expect(stepLog.starts).toEqual([]);
    expect(running.snapshot()).toEqual([]);
  });

  test.each(["command", "reopen"] as const)(
    "a %s callback that cancels before rejecting leaves no unhandled rejection",
    async (property) => {
      const running = await startHost();
      const controller = new AbortController();
      const unhandled: unknown[] = [];
      const onUnhandled = (error: unknown) => unhandled.push(error);
      process.on("unhandledRejection", onUnhandled);

      try {
        await expect(
          running.run(
            step({
              command: "true",
              [property]: async () => {
                controller.abort();
                throw new Error("callback rejection after cancelling");
              },
              result: z.object({ plan: z.string() }),
            }),
            { signal: controller.signal },
          ),
        ).rejects.toThrow(/cancelled before it started/);
        await new Promise((resolve) => setImmediate(resolve));

        expect(unhandled).toEqual([]);
        expect(stepLog.starts).toEqual([]);
        expect(running.snapshot()).toEqual([]);
        expect(output.size).toBe(0);
        expect(schemas.size).toBe(0);
      } finally {
        process.removeListener("unhandledRejection", onUnhandled);
      }
    },
  );

  test("a cancelled signal prevents callback evaluation", async () => {
    const running = await startHost();
    const controller = new AbortController();
    controller.abort();
    let called = false;

    await expect(
      running.run(
        step({
          command: () => {
            called = true;
            return "true";
          },
        }),
        { signal: controller.signal },
      ),
    ).rejects.toThrow(/cancelled before it started/);
    expect(called).toBe(false);
    expect(stepLog.starts).toEqual([]);
  });

  test("stop does not wait for callback preparation that never settles", async () => {
    const running = await startHost();
    const command = deferred<string>();
    let preparing = false;
    const run = running.run(
      step({
        command: async () => {
          preparing = true;
          return await command.promise;
        },
      }),
    );
    const rejected = run.catch((error: unknown) => error);
    await expect.poll(() => preparing).toBe(true);

    const stopped = await Promise.race([
      running.stop().then(() => true),
      new Promise<false>((resolve) => setTimeout(() => resolve(false), 250)),
    ]);

    expect(stopped).toBe(true);
    const error = await rejected;
    expect(error).toBeInstanceOf(Error);
    expect((error as Error).message).toMatch(/cancelled before it started/);
    expect(stepLog.starts).toEqual([]);
  });

  test("a result step resolves with the outcome the process reports, then ends the PTY", async () => {
    const running = await startHost({ completionGraceMs: 100 });
    let started: string | undefined;
    const run = running.run(step({ command: "sleep 60", result: z.object({ plan: z.string() }) }), {
      onStarted: (id) => (started = id),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await stepLog.settle(started!, { status: "succeeded", data: { plan: "the plan" } });

    const { outcome } = await run;
    expect(outcome).toEqual({ status: "succeeded", data: { plan: "the plan" } });
    await expect
      .poll(() => output.get(started!) ?? "", { timeout: 5_000 })
      .toContain("[exited: 143]");
  });

  test("a endOn step waits for its report rather than for the process", async () => {
    const running = await startHost({ completionGraceMs: 100 });
    let started: string | undefined;
    const run = running.run(step({ command: "sleep 60", endOn: () => false }), {
      onStarted: (id) => (started = id),
    });
    await new Promise((resolve) => setTimeout(resolve, 200));
    await stepLog.settle(started!, { status: "succeeded", data: { event: "TurnEnded" } });

    const { outcome } = await run;
    expect(outcome).toEqual({ status: "succeeded", data: { event: "TurnEnded" } });
    await expect
      .poll(() => output.get(started!) ?? "", { timeout: 5_000 })
      .toContain("[exited: 143]");
  });

  test("a result step that exits without reporting fails after the grace", async () => {
    const running = await startHost({ reportGraceMs: 200 });
    const { runId, outcome } = await running.run(
      step({ command: "exit 0", result: z.object({ plan: z.string() }) }),
    );

    expect(outcome.status).toBe("failed");
    expect(outcome.data).toEqual({
      exitCode: 0,
      reason: "The step exited with code 0 without reporting an outcome.",
    });
    expect(stepLog.outcomes.get(runId)).toEqual(outcome);
  });

  test("a report that lands within the grace after exit wins", async () => {
    const running = await startHost({ reportGraceMs: 2_000 });
    let started: string | undefined;
    const run = running.run(step({ command: "exit 0", result: z.object({ plan: z.string() }) }), {
      onStarted: (id) => (started = id),
    });
    await expect
      .poll(() => (output.get(started!) ?? "").includes("[exited: 0]"), { timeout: 10_000 })
      .toBe(true);
    await stepLog.settle(started!, { status: "succeeded", data: { plan: "late" } });

    const { outcome } = await run;
    expect(outcome).toEqual({ status: "succeeded", data: { plan: "late" } });
  });

  test("a start that cannot be recorded refuses to spawn and rejects", async () => {
    const running = await startHost();
    stepLog.failStarts = true;
    await expect(running.run(step({ command: "true" }))).rejects.toThrow(/log is down/);
    expect(stepLog.outcomes.size).toBe(0);
    expect(running.snapshot()).toEqual([]);
  });

  test.each([
    ["an exit-code", {}],
    ["a result", { result: z.object({ plan: z.string() }) }],
  ])("aborting the run's signal kills %s step, fails it and rejects", async (_kind, overrides) => {
    const running = await startHost();
    const controller = new AbortController();
    let started: string | undefined;
    const run = running.run(step({ command: "sleep 60", ...overrides }), {
      signal: controller.signal,
      onStarted: (id) => (started = id),
    });
    const rejected = run.catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 200));
    controller.abort();

    const error = await rejected;
    const reason = "The handler stopped before the step finished.";
    expect(error).toBeInstanceOf(StepCancelled);
    expect((error as StepCancelled).data).toEqual({ reason });
    expect(stepLog.outcomes.get(started!)).toEqual({
      status: "failed",
      data: { exitCode: 143, reason },
    });
  });

  test("stop() terminates a running step, records its outcome and rejects", async () => {
    const running = await startHost();
    let started: string | undefined;
    const run = running.run(step({ command: "sleep 60" }), { onStarted: (id) => (started = id) });
    const rejected = run.catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 200));
    await running.stop();

    const error = await rejected;
    const reason = "stelis stopped before the step finished.";
    expect(error).toBeInstanceOf(StepCancelled);
    expect((error as StepCancelled).data).toEqual({ reason });
    expect(stepLog.outcomes.get(started!)).toEqual({
      status: "failed",
      data: { exitCode: 143, reason },
    });
  });

  test("boot sweep fails every step a previous process left running", async () => {
    await startHost({
      boardRuns: [
        stranded("left-running", "running"),
        stranded("also-running", "running"),
        stranded("a-session", "running", "stelis.bot.session"),
        { ...stranded("done", "succeeded"), data: {} },
      ],
    });

    expect([...stepLog.outcomes.keys()].sort()).toEqual(["also-running", "left-running"]);
    expect(stepLog.outcomes.get("left-running")).toEqual({
      status: "failed",
      data: { reason: "The step did not survive the last `stelis start`." },
    });
  });

  test("the sweep closes stranded steps without the host being started", async () => {
    stepLog = new FakeStepLog();
    const runs = [stranded("left-running", "running")];
    const unstarted = new StepHost({
      processes: new PtyProcessHost({ projectRoot: process.cwd(), configKey: "handlers" }),
      runBoard: {
        get: (runId) => runs.find((run) => run.runId === runId),
        all: () => runs,
      },
      stepLog,
      waitForOutcome: (runId, options) => stepLog.wait(runId, options),
      schemas: new Map(),
    });

    await unstarted.sweep();

    expect(stepLog.outcomes.get("left-running")).toEqual({
      status: "failed",
      data: { reason: "The step did not survive the last `stelis start`." },
    });
  });

  test("reopen runs the step's reopen command in the kept terminal, and reports nothing", async () => {
    const running = await startHost();
    const { runId } = await running.run(
      step({
        command: "echo first-pass",
        reopen: ({ runId: id }) => `echo "again-${id}"`,
      }),
    );
    boardRuns.push(stranded(runId, "succeeded"));

    expect(running.reopen(runId)).toBeUndefined();
    await expect
      .poll(() => output.get(runId) ?? "", { timeout: 5_000 })
      .toContain(`again-${runId}`);
    expect(running.scrollback(runId).join("")).toContain("first-pass");
    expect(stepLog.outcomes.size).toBe(1);
  });

  test("an async reopen function resolves once and its recorded string survives pruning", async () => {
    const running = await startHost({ maxFinishedRuns: 0 });
    let reopenCalls = 0;
    const { runId } = await running.run(
      step({
        command: "true",
        reopen: async ({ runId: id }) => {
          reopenCalls += 1;
          await Promise.resolve();
          return `echo persisted-${id}`;
        },
      }),
    );
    const tags = stepLog.starts[0]!.tags;
    boardRuns.push({
      ...stranded(runId, "succeeded"),
      tags,
      data: { exitCode: 0 },
    });

    expect(running.snapshot()).toEqual([]);
    expect(tags["reopen"]).toBe(`echo persisted-${runId}`);
    expect(running.reopen(runId)).toBeUndefined();
    await expect
      .poll(() => output.get(runId) ?? "", { timeout: 5_000 })
      .toContain(`persisted-${runId}`);
    expect(reopenCalls).toBe(1);
  });

  test("reopen refuses what it cannot open", async () => {
    const running = await startHost();
    const { runId } = await running.run(step({ command: "true", reopen: "sleep 60" }));
    const plain = (await running.run(step({ command: "true" }))).runId;

    expect(running.reopen("t-404")).toBe("unknown-run");

    boardRuns.push(stranded(plain, "succeeded"), stranded(runId, "running"));
    expect(running.reopen(plain)).toBe("not-declared");
    expect(running.reopen(runId)).toBe("not-finished");

    boardRuns.splice(0, boardRuns.length, stranded(runId, "succeeded"));
    expect(running.reopen(runId)).toBeUndefined();
    expect(running.reopen(runId)).toBe("already-open");
  });

  test("reopen restores a failed run from its recorded command after the terminal was lost", async () => {
    const runId = "failed-claude";
    const running = await startHost({
      boardRuns: [
        {
          ...stranded(runId, "failed"),
          tags: {
            commandId: "c-1",
            handler: "ImplementIssue",
            command: "false",
            reopen: `echo resumed-${runId}`,
          },
        },
      ],
    });

    expect(running.snapshot()).toEqual([]);
    expect(running.reopen(runId)).toBeUndefined();
    await expect
      .poll(() => output.get(runId) ?? "", { timeout: 5_000 })
      .toContain(`resumed-${runId}`);
  });

  test("the snapshot flags the runs holding a reopen command", async () => {
    const running = await startHost();
    const { runId } = await running.run(step({ command: "true", reopen: "echo again" }));
    const plain = (await running.run(step({ command: "true" }))).runId;

    const byId = new Map(running.snapshot().map((health) => [health.runId, health]));
    expect(byId.get(runId)?.reopenable).toBe(true);
    expect(byId.get(plain)?.reopenable).toBeUndefined();
  });

  test("the terminal surface serves the step's scrollback", async () => {
    const running = await startHost();
    const { runId } = await running.run(step({ command: "echo hello-terminal" }));
    expect(running.has(runId)).toBe(true);
    expect(running.scrollback(runId).join("")).toContain("hello-terminal");
    const health = running.snapshot().find((s) => s.runId === runId)!;
    expect(health.runType).toBe(STEP_RUN_TYPE);
    expect(health.status).toBe("exited");
    expect(health.exitCode).toBe(0);
  });
});

function deferred<T>(): {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
} {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
