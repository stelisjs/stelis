// Real PTYs against real scripts — integration for the processes a tick
// spawns, not for any store. The run log is a recorder: what is under test is
// which lifecycle facts a run leaves behind, in which order, and what its
// terminal keeps.

import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import type { TaskState } from "../../tasks/task-fold.js";
import {
  CronHost,
  cronOrigin,
  type CronDef,
  type CronRun,
  type CronRunLog,
  type CronTimers,
} from "../cron-host.js";

const ORCHID_URL = "http://localhost:4242";

// A schedule that will not fire during a test on its own: every January 1st.
const NEVER_SOON = "0 0 1 1 *";

// Every lifecycle call, in the order it was made.
interface LoggedCall {
  kind: "dispatched" | "claimed" | "succeeded" | "failed";
  run: CronRun;
  correlationId?: string;
  data?: Record<string, unknown>;
}

class RecordingRunLog implements CronRunLog {
  readonly calls: LoggedCall[] = [];
  failDispatch = false;

  async dispatched(run: CronRun): Promise<string> {
    if (this.failDispatch) throw new Error("log is down");
    this.calls.push({ kind: "dispatched", run });
    return `corr-${run.taskId}`;
  }

  async claimed(run: CronRun, correlationId: string): Promise<void> {
    this.calls.push({ kind: "claimed", run, correlationId });
  }

  async succeeded(
    run: CronRun,
    correlationId: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    this.calls.push({ kind: "succeeded", run, correlationId, data });
  }

  async failed(
    run: CronRun,
    correlationId: string,
    data: Record<string, unknown>,
  ): Promise<void> {
    this.calls.push({ kind: "failed", run, correlationId, data });
  }
}

let host: CronHost | undefined;
let runLog: RecordingRunLog;
let dir: string;

afterEach(async () => {
  await host?.stop();
  host = undefined;
});

interface Overrides {
  boardTasks?: TaskState[];
  recordOutput?(taskId: string, chunk: string): void;
  warn?(message: string): void;
  maxFinishedRuns?: number;
  timers?: CronTimers;
}

function reset(): void {
  runLog = new RecordingRunLog();
  dir = mkdtempSync(join(tmpdir(), "orchid-cron-"));
}

// A script fixture: written beside the test's project root, TypeScript to prove
// the runner strips types the way the config loader does.
function script(name: string, source: string): string {
  writeFileSync(join(dir, name), source);
  return name;
}

async function startHost(
  entries: Record<string, CronDef>,
  overrides: Overrides = {},
): Promise<void> {
  host = new CronHost({
    entries,
    projectRoot: dir,
    taskBoard: { all: () => overrides.boardTasks ?? [] },
    runLog,
    recordOutput: overrides.recordOutput,
    warn: overrides.warn,
    killTimeoutMs: 500,
    maxFinishedRuns: overrides.maxFinishedRuns,
    timers: overrides.timers,
  });
  await host.start(ORCHID_URL);
}

const until = async (done: () => boolean): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const kinds = () => runLog.calls.map((call) => call.kind);
const call = (kind: LoggedCall["kind"]) => runLog.calls.find((c) => c.kind === kind);
const output = (taskId: string) => host!.scrollback(taskId).join("");

const boardTask = (over: Partial<TaskState> & Pick<TaskState, "taskId" | "taskType">) => ({
  input: {},
  correlationId: `corr-${over.taskId}`,
  dispatchedAt: new Date(),
  dispatchPosition: 1,
  status: "pending" as const,
  ...over,
});

describe("CronHost", () => {
  test("a tick runs the script and records the whole lifecycle on exit 0", async () => {
    reset();
    const ok = script(
      "ok.ts",
      `const greeting: string = "hello from";\n` +
        `console.log(greeting, process.env.ORCHID_TASK_ID, process.env.ORCHID_URL);\n` +
        `console.log("run", process.env.ORCHID_CORRELATION_ID);\n`,
    );
    await startHost({ tick: { cron: NEVER_SOON, script: ok } });

    await host!.trigger("tick");

    expect(kinds()).toEqual(["dispatched", "claimed", "succeeded"]);
    const { taskId } = call("dispatched")!.run;
    expect(call("claimed")).toMatchObject({ correlationId: `corr-${taskId}` });
    expect(call("succeeded")).toMatchObject({
      correlationId: `corr-${taskId}`,
      data: { exitCode: 0 },
    });

    expect(host!.has(taskId)).toBe(true);
    expect(host!.snapshot()).toMatchObject([
      { taskId, taskType: "tick", status: "exited", exitCode: 0 },
    ]);
    expect(output(taskId)).toContain(`hello from ${taskId} ${ORCHID_URL}`);
    expect(output(taskId)).toContain(`run corr-${taskId}`);
    // The terminal opens with the echo of what ran.
    expect(output(taskId)).toContain("$ node");
    expect(cronOrigin(taskId)).toBe(`cron:${taskId}`);
  });

  test("a non-zero exit fails the run with its exit code", async () => {
    reset();
    const bad = script("bad.ts", "process.exit(3);\n");
    await startHost({ tick: { cron: NEVER_SOON, script: bad } });

    await host!.trigger("tick");

    expect(kinds()).toEqual(["dispatched", "claimed", "failed"]);
    expect(call("failed")).toMatchObject({ data: { exitCode: 3 } });
  });

  test("everything the script writes reaches recordOutput, exit note included", async () => {
    reset();
    const chunks: string[] = [];
    const ok = script("ok.ts", 'console.log("recorded line");\n');
    await startHost(
      { tick: { cron: NEVER_SOON, script: ok } },
      { recordOutput: (_taskId, chunk) => chunks.push(chunk) },
    );

    await host!.trigger("tick");

    const recorded = chunks.join("");
    expect(recorded).toContain("recorded line");
    expect(recorded).toContain("[orchid] cron script exited with code 0");
  });

  test("a tick that lands while the previous run is still going is skipped", async () => {
    reset();
    const warnings: string[] = [];
    const slow = script("slow.ts", "setTimeout(() => {}, 60_000);\n");
    await startHost(
      { tick: { cron: NEVER_SOON, script: slow } },
      { warn: (message) => warnings.push(message) },
    );

    const first = host!.trigger("tick");
    await until(() => runLog.calls.some((c) => c.kind === "claimed"));
    await host!.trigger("tick");

    expect(warnings.some((w) => w.includes("skipped a tick"))).toBe(true);
    expect(kinds().filter((kind) => kind === "dispatched")).toHaveLength(1);

    await host!.stop();
    await first;
  });

  test("stop kills a running script and its run fails with the signal's exit code", async () => {
    reset();
    const slow = script("slow.ts", "setTimeout(() => {}, 60_000);\n");
    await startHost({ tick: { cron: NEVER_SOON, script: slow } });

    const run = host!.trigger("tick");
    await until(() => runLog.calls.some((c) => c.kind === "claimed"));
    await host!.stop();
    await run;

    const failed = call("failed");
    expect(failed).toBeDefined();
    // SIGTERM as 128 + 15, whether the shell in front reported it or the
    // process died of the signal itself.
    expect(failed!.data).toMatchObject({ exitCode: 143 });
  });

  test("a tick that cannot even dispatch is a warning and no run", async () => {
    reset();
    const warnings: string[] = [];
    const ok = script("ok.ts", "");
    await startHost(
      { tick: { cron: NEVER_SOON, script: ok } },
      { warn: (message) => warnings.push(message) },
    );

    runLog.failDispatch = true;
    await host!.trigger("tick");

    expect(runLog.calls).toEqual([]);
    expect(host!.snapshot()).toEqual([]);
    expect(warnings.some((w) => w.includes("could not dispatch"))).toBe(true);
  });

  test("the boot sweep fails the cron runs a dead process left open, and nothing else", async () => {
    reset();
    const ok = script("ok.ts", "");
    await startHost(
      { tick: { cron: NEVER_SOON, script: ok } },
      {
        boardTasks: [
          // Dispatched but never claimed: dead between the two appends.
          boardTask({ taskId: "left-pending", taskType: "tick" }),
          // Claimed by the cron host that died.
          boardTask({
            taskId: "left-running",
            taskType: "tick",
            status: "running",
            claimedBy: cronOrigin("left-running"),
          }),
          // A run someone else claimed is theirs.
          boardTask({
            taskId: "human-claimed",
            taskType: "tick",
            status: "running",
            claimedBy: "cli",
          }),
          // Done runs and other types are none of the sweep's business.
          boardTask({ taskId: "done", taskType: "tick", status: "succeeded" }),
          boardTask({ taskId: "other", taskType: "review" }),
        ],
      },
    );

    const failed = runLog.calls.filter((c) => c.kind === "failed");
    expect(failed.map((c) => c.run.taskId).sort()).toEqual(["left-pending", "left-running"]);
    expect(failed[0]!.data).toMatchObject({
      reason: expect.stringContaining("did not survive"),
    });
    expect(failed[0]!.correlationId).toBe("corr-left-pending");
  });

  test("only the newest finished runs keep their terminals", async () => {
    reset();
    const ok = script("ok.ts", "");
    await startHost({ tick: { cron: NEVER_SOON, script: ok } }, { maxFinishedRuns: 1 });

    await host!.trigger("tick");
    await host!.trigger("tick");

    const [first, second] = runLog.calls
      .filter((c) => c.kind === "dispatched")
      .map((c) => c.run.taskId);
    expect(host!.has(first!)).toBe(false);
    expect(host!.has(second!)).toBe(true);
  });

  test("an armed schedule fires when its minute arrives", async () => {
    reset();
    // A manual clock: the host sleeps in bounded stretches, and the test walks
    // time forward one stretch at a time.
    let nowMs = new Date(2026, 0, 1, 10, 2).getTime();
    const timers: { callback: () => void; ms: number }[] = [];
    const manual: CronTimers = {
      now: () => nowMs,
      setTimeout: (callback, ms) => {
        const timer = { callback, ms };
        timers.push(timer);
        return timer;
      },
      clearTimeout: (timer) => {
        const index = timers.indexOf(timer as { callback: () => void; ms: number });
        if (index >= 0) timers.splice(index, 1);
      },
    };
    const ok = script("ok.ts", "");
    await startHost({ tick: { cron: "*/5 * * * *", script: ok } }, { timers: manual });

    // Walk to 10:05, stretch by stretch; the tick fires only when it arrives.
    while (runLog.calls.length === 0) {
      expect(timers.length).toBe(1);
      const timer = timers.shift()!;
      expect(timer.ms).toBeLessThanOrEqual(60_000);
      nowMs += timer.ms;
      timer.callback();
      expect(nowMs).toBeLessThanOrEqual(new Date(2026, 0, 1, 10, 5).getTime());
    }
    expect(nowMs).toBe(new Date(2026, 0, 1, 10, 5).getTime());

    await until(() => kinds().includes("succeeded"));
    // Re-armed for 10:10.
    expect(timers).toHaveLength(1);
  });

  test("trigger refuses an entry the config does not declare", async () => {
    reset();
    const ok = script("ok.ts", "");
    await startHost({ tick: { cron: NEVER_SOON, script: ok } });

    await expect(host!.trigger("nope")).rejects.toThrow(/No cron entry "nope"/);
  });
});
