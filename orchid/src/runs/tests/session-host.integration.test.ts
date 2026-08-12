// Real PTYs against real commands — integration for the processes it spawns,
// not for any store. The board is a fake: what is under test is which task gets
// a session and what happens to the task when the session goes, and a fake board
// is the only way to drive a claim at the exact moment a test needs one.

import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, test } from "vitest";
import { ASK_TASK_TYPE } from "../../orchidTasks.js";
import { shellQuote } from "../shell-quote.js";
import type { TaskState, TaskStatus } from "../../tasks/task-fold.js";
import {
  SessionHost,
  sessionOrigin,
  type SessionConfig,
  type SessionTaskBoard,
  type TaskFailure,
  type TaskRelease,
} from "../session-host.js";

const ORCHID_URL = "http://localhost:4242";

// The board a session host reads, driven by hand: a test dispatches, claims and
// completes at the moments it wants them.
class FakeBoard implements SessionTaskBoard {
  readonly #tasks = new Map<string, TaskState>();
  readonly #listeners = new Set<() => void>();
  #position = 0;

  dispatch(
    taskId: string,
    taskType: string,
    input: Record<string, unknown> = {},
    pipelineId?: string,
  ): string {
    this.#position += 1;
    this.#tasks.set(taskId, {
      taskId,
      taskType,
      input,
      correlationId: "corr",
      pipelineId,
      dispatchedAt: new Date(),
      dispatchPosition: this.#position,
      status: "pending",
    });
    this.#notify();
    return taskId;
  }

  claim(taskId: string, origin: string): void {
    this.#set(taskId, { status: "running", claimedBy: origin });
  }

  complete(taskId: string, status: TaskStatus = "succeeded"): void {
    this.#set(taskId, { status });
  }

  release(taskId: string): void {
    const task = this.#require(taskId);
    const { claimedBy: _released, ...rest } = task;
    this.#tasks.set(taskId, { ...rest, status: "pending" });
    this.#notify();
  }

  get(taskId: string): TaskState | undefined {
    return this.#tasks.get(taskId);
  }

  all(): TaskState[] {
    return [...this.#tasks.values()].sort(
      (a, b) => a.dispatchPosition - b.dispatchPosition,
    );
  }

  onChange(listener: () => void): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  #set(taskId: string, patch: Partial<TaskState>): void {
    this.#tasks.set(taskId, { ...this.#require(taskId), ...patch });
    this.#notify();
  }

  #require(taskId: string): TaskState {
    const task = this.#tasks.get(taskId);
    if (task === undefined) throw new Error(`No task "${taskId}" on the fake board.`);
    return task;
  }

  #notify(): void {
    for (const listener of [...this.#listeners]) listener();
  }
}

let host: SessionHost | undefined;
let board: FakeBoard;
let releases: TaskRelease[];
let fails: TaskFailure[];
let dir: string;

afterEach(async () => {
  await host?.stop();
  host = undefined;
});

interface Overrides {
  releaseGraceMs?: number;
  completionGraceMs?: number;
  maxFinishedSessions?: number;
  warn?(message: string): void;
  taskPrompt?(taskId: string): string | undefined;
  recordOutput?(taskId: string, chunk: string): void;
  // Replaces what a settle records: a project whose `onFail` rejects the host's
  // data, or a test that drives the board's outcomes itself.
  onFail?(failure: TaskFailure): Promise<void>;
}

function newHost(entries: SessionConfig[], overrides: Overrides = {}): SessionHost {
  board = board ?? new FakeBoard();
  return new SessionHost({
    entries,
    projectRoot: process.cwd(),
    taskBoard: board,
    taskPrompt: overrides.taskPrompt,
    onRelease: async (release) => {
      releases.push(release);
      board.release(release.taskId);
    },
    onFail: async (failure) => {
      if (overrides.onFail !== undefined) return overrides.onFail(failure);
      fails.push(failure);
      board.complete(failure.taskId, "failed");
    },
    recordOutput: overrides.recordOutput,
    warn: overrides.warn,
    killTimeoutMs: 500,
    releaseGraceMs: overrides.releaseGraceMs ?? 100,
    completionGraceMs: overrides.completionGraceMs,
    maxFinishedSessions: overrides.maxFinishedSessions,
  });
}

async function startHost(entries: SessionConfig[], overrides: Overrides = {}): Promise<void> {
  host = newHost(entries, overrides);
  await host.start(ORCHID_URL);
}

// Fresh state per test, and a directory for the commands that write files.
function reset(): void {
  board = new FakeBoard();
  releases = [];
  fails = [];
  dir = mkdtempSync(join(tmpdir(), "orchid-session-"));
}

const until = async (done: () => boolean): Promise<void> => {
  const deadline = Date.now() + 10_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

const health = (taskId: string) =>
  host!.snapshot().find((session) => session.taskId === taskId);

const exited = (taskId: string) => health(taskId)?.status === "exited";

const failure = (taskId: string) => fails.find((recorded) => recorded.taskId === taskId);

const output = (taskId: string) => host!.scrollback(taskId).join("");

// A session that announces itself and then stays up until something takes it
// down. `exec` so the signal reaches `sleep` rather than a shell in front of it,
// and the inner `sh -c` because the appended task id goes to the end of the
// string — on `sleep` itself it would be an invalid interval.
const STAYS_UP = `sh -c 'echo ready; exec sleep 100' session`;

describe("SessionHost", () => {
  test("a dispatched eligible task gets a session, with the id last and the origin in its environment", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([
      {
        types: ["implement"],
        command: 'echo "argc=$#"; printf "arg=[%s] url=$ORCHID_URL origin=$ORCHID_CLAIM_ORIGIN\n"',
      },
    ]);

    await until(() => exited(taskId));
    expect(output(taskId)).toContain("argc=1");
    expect(output(taskId)).toContain(`arg=[${taskId}]`);
    expect(output(taskId)).toContain(`url=${ORCHID_URL}`);
    expect(output(taskId)).toContain(`origin=${sessionOrigin(taskId)}`);
    expect(health(taskId)).toMatchObject({ taskType: "implement", exitCode: 0 });
  });

  // What an `emit` from the session's own script attributes to.
  test("the task's lineage is in the session's environment", async () => {
    reset();
    const solo = board.dispatch("t-1", "implement");
    const routed = board.dispatch("t-2", "implement", {}, "p-1");
    await startHost([
      {
        types: ["implement"],
        maxConcurrent: 2,
        command:
          'printf "task=$ORCHID_TASK_ID corr=$ORCHID_CORRELATION_ID pipe=[$ORCHID_PIPELINE_ID]\n"',
      },
    ]);

    await until(() => exited(solo) && exited(routed));
    expect(output(solo)).toContain(`task=${solo} corr=corr pipe=[]`);
    expect(output(routed)).toContain(`task=${routed} corr=corr pipe=[]`);
  });

  // A session's command is assembled from an entry and a task, so the terminal
  // that runs it is where a human reads what that came to.
  test("the terminal echoes the command line the session ran, task id included", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: "echo hello" }]);

    await until(() => exited(taskId));
    // Dim, so it reads as the echo it is rather than as something the task wrote.
    expect(output(taskId)).toContain(`\x1b[2m$ echo hello ${taskId}\x1b[0m\r\n`);
  });

  // The reason `env` is not a prop, and the reason the id is appended as `"$@"`
  // rather than spliced into the string.
  test("shell syntax in the command works, and the appended id survives its own characters", async () => {
    reset();
    const taskId = board.dispatch("weird id 'quoted' $x", "implement");
    await startHost([
      { types: ["implement"], command: `GREETING=hei sh -c 'echo "$GREETING [$1]" | cat' session` },
    ]);

    await until(() => exited(taskId));
    expect(output(taskId)).toContain(`hei [${taskId}]`);
  });

  // What the function form is for: one entry over several types, each worked its
  // own way, off the task the session is about to be spawned for. Nothing is
  // appended to what it returns — the command line is the function's, whole.
  test("a command function is called per task and its string is the whole command line", async () => {
    reset();
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "review");
    const seen: string[] = [];
    await startHost([
      {
        types: ["implement", "review"],
        maxConcurrent: 2,
        command: ({ taskId, taskType }) => {
          seen.push(taskId);
          return `echo "worked ${taskType} argc=$#"`;
        },
      },
    ]);

    await until(() => exited("t-1") && exited("t-2"));
    expect(seen).toEqual(["t-1", "t-2"]);
    expect(output("t-1")).toContain("worked implement argc=0");
    expect(output("t-2")).toContain("worked review argc=0");
  });

  test("the task's input reaches the command function", async () => {
    reset();
    board.dispatch("t-1", "implement", { model: "opus" });
    await startHost([
      { types: ["implement"], command: ({ input }) => `echo model=${String(input.model)}` },
    ]);

    await until(() => exited("t-1"));
    expect(output("t-1")).toContain("model=opus");
  });

  // A command that runs the agent itself has to carry the task's own prompt, which
  // is what makes the prompt part of what a command is built from.
  test("a command function renders the task's prompt, and only when it reads it", async () => {
    reset();
    const asked: string[] = [];
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "review");
    await startHost(
      [
        {
          types: ["implement"],
          command: (task) => `echo ${shellQuote(task.prompt)}`,
        },
        { types: ["review"], command: () => "echo no prompt needed" },
      ],
      {
        taskPrompt: (taskId) => {
          asked.push(taskId);
          return `work "${taskId}" — it's quoted, and\nmultiline`;
        },
      },
    );

    await until(() => exited("t-1") && exited("t-2"));
    expect(output("t-1")).toContain(`work "t-1" — it's quoted, and`);
    expect(output("t-1")).toContain("multiline");
    expect(asked).toEqual(["t-1"]);
    // A multi-line command echoes as the lines it is, each returned to column 0.
    expect(output("t-1")).toContain(`and\r\nmultiline'\x1b[0m\r\n`);
  });

  // `prompt` is optional on a task definition, so a command reading one from a
  // type that defines none is the config contradicting itself.
  test("reading the prompt of a task type that defines none fails that session", async () => {
    reset();
    const warnings: string[] = [];
    board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: (task) => `echo ${task.prompt}` }], {
      taskPrompt: () => undefined,
      warn: (message) => warnings.push(message),
    });

    await until(() => board.get("t-1")!.status === "failed");
    expect(warnings[0]).toContain('task type "implement" defines no `prompt`');
    expect(failure("t-1")?.reason).toContain("defines no `prompt`");
  });

  // A config's own bug, so it costs that task its one attempt and nothing else.
  test("a command function that throws or returns nothing usable fails only its own session", async () => {
    reset();
    const warnings: string[] = [];
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "implement");
    board.dispatch("t-3", "implement");
    await startHost(
      [
        {
          types: ["implement"],
          maxConcurrent: 3,
          command: ({ taskId }) => {
            if (taskId === "t-1") throw new Error("no model configured");
            if (taskId === "t-2") return "";
            return "echo ran";
          },
        },
      ],
      { warn: (message) => warnings.push(message) },
    );

    await until(() => exited("t-3"));
    expect(health("t-1")?.exitCode).toBe(1);
    expect(warnings[0]).toContain("no model configured");
    expect(warnings[1]).toContain("returned an empty string");
    // The third task's session is unaffected, and neither failed one is retried.
    expect(output("t-3")).toContain("ran");
    // Their one attempt is spent, so each task carries what went wrong.
    await until(() => board.get("t-1")!.status === "failed");
    expect(failure("t-1")?.reason).toContain("no model configured");
    expect(failure("t-2")?.reason).toContain("returned an empty string");
    expect(releases).toEqual([]);
  });

  test("a task type with no entry, and a built-in type, never get a session", async () => {
    reset();
    board.dispatch("t-other", "review");
    board.dispatch("ask-1", ASK_TASK_TYPE);
    // Declared regardless, which is exactly what must not be honoured.
    await startHost([{ types: ["implement", ASK_TASK_TYPE], command: "true" }]);

    // Nothing to wait for, so give the pump every chance to have run.
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(host!.snapshot()).toEqual([]);
  });

  test("maxConcurrent 1 runs two pending tasks one after the other, oldest first", async () => {
    reset();
    const order = join(dir, "order");
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "implement");
    await startHost([
      {
        types: ["implement"],
        maxConcurrent: 1,
        command: `sh -c 'echo "$1" >> ${order}; sleep 0.15' session`,
      },
    ]);

    // The second only starts once the first is gone.
    await until(() => health("t-1")?.status === "running");
    expect(health("t-2")).toBeUndefined();

    await until(() => exited("t-1") && exited("t-2"));
    expect(readFileSync(order, "utf8").trim().split("\n")).toEqual(["t-1", "t-2"]);
  });

  test("entries fill independently: one at capacity does not block another", async () => {
    reset();
    board.dispatch("impl-1", "implement");
    board.dispatch("impl-2", "implement");
    board.dispatch("doc-1", "write-docs");
    await startHost([
      { types: ["implement"], maxConcurrent: 1, command: "sleep 0.3" },
      { types: ["write-docs"], maxConcurrent: 1, command: "sleep 0.3" },
    ]);

    await until(
      () => health("impl-1")?.status === "running" && health("doc-1")?.status === "running",
    );
    // The busy entry's queue waits; the other repository's does not.
    expect(health("impl-2")).toBeUndefined();
  });

  test("maxConcurrent runs that many at once", async () => {
    reset();
    for (const id of ["t-1", "t-2", "t-3"]) board.dispatch(id, "implement");
    await startHost([{ types: ["implement"], maxConcurrent: 2, command: "sleep 0.3" }]);

    await until(() => host!.snapshot().filter((s) => s.status === "running").length === 2);
    expect(health("t-3")).toBeUndefined();
    await until(() => health("t-3") !== undefined);
  });

  test("a task type claimed by two entries is a config error", () => {
    reset();
    expect(() =>
      newHost([
        { types: ["implement"], command: "true" },
        { types: ["review", "implement"], command: "true" },
      ]),
    ).toThrow(/"implement" is claimed by two session entries/);
  });

  test("a session that exits having never claimed fails its task, and its scrollback stays", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([
      { types: ["implement"], command: `sh -c 'echo never-claimed; exit 4' session` },
    ]);

    await until(() => exited(taskId));
    expect(health(taskId)?.exitCode).toBe(4);
    // Nothing here claims a task twice, so no board change relaunches this one.
    board.dispatch("t-2", "review");
    board.dispatch("t-3", "review");
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(host!.snapshot()).toHaveLength(1);
    expect(board.get(taskId)!.status).toBe("failed");
    expect(failure(taskId)?.reason).toContain("exited with code 4");
    expect(output(taskId)).toContain("never-claimed");
    // The exit note: modes reset, so a replaying viewer can scroll again.
    expect(output(taskId)).toContain("\x1b[?1049l");
    expect(output(taskId)).toContain("\x1b[?1000;1002;1003;1006l");
    expect(output(taskId)).toContain("[exited: 4]");
    expect(releases).toEqual([]);
  });

  test("reopen runs the entry's reopen command in the kept terminal, and its exit releases nothing", async () => {
    reset();
    const recorded: string[] = [];
    const taskId = board.dispatch("t-1", "implement");
    await startHost(
      [
        {
          types: ["implement"],
          command: `sh -c 'echo worked' session`,
          reopen: (task) => `echo "revisit-${task.taskId}"`,
        },
      ],
      { recordOutput: (_taskId, chunk) => recorded.push(chunk) },
    );
    // The run's end settled the task, which is what makes it reopenable.
    await until(() => board.get(taskId)!.status === "failed");

    expect(host!.reopen(taskId)).toBeUndefined();
    await until(() => output(taskId).includes(`revisit-${taskId}`) && exited(taskId));

    // The run's own scrollback stays underneath what the reopen wrote.
    expect(output(taskId)).toContain("worked");
    // One settle, from the run — the reopened terminal works nothing.
    expect(fails).toHaveLength(1);
    expect(releases).toEqual([]);
    // Twice — the command echo and the output; a re-subscribed terminal would double it.
    expect(recorded.join("").split(`revisit-${taskId}`)).toHaveLength(3);
  });

  test("a written reopen string runs exactly as written, nothing appended", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([
      {
        types: ["implement"],
        command: `sh -c 'echo worked' session`,
        reopen: `sh -c 'echo "args=$#"' reopen`,
      },
    ]);
    await until(() => board.get(taskId)!.status === "failed");

    expect(host!.reopen(taskId)).toBeUndefined();
    await until(() => output(taskId).includes("args=0"));
  });

  test("reopen refuses what it cannot open", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    const plain = board.dispatch("t-2", "review");
    await startHost([
      { types: ["implement"], command: STAYS_UP, reopen: `sh -c 'echo again' reopen` },
      { types: ["review"], command: `sh -c 'echo done' session` },
    ]);
    await until(() => board.get(plain)!.status === "failed");

    expect(host!.reopenableTypes()).toEqual(["implement"]);
    expect(host!.reopen("t-404")).toBe("unknown-task");
    expect(host!.reopen(plain)).toBe("not-declared");
    // Once t-1 completes, its session — inside the completion grace — is the
    // open terminal already.
    expect(host!.reopen(taskId)).toBe("not-finished");
    board.claim(taskId, sessionOrigin(taskId));
    board.complete(taskId);
    expect(host!.reopen(taskId)).toBe("already-open");
  });

  test("a reopened terminal neither holds capacity nor is wound down with completed tasks", async () => {
    reset();
    const first = board.dispatch("t-1", "implement");
    await startHost(
      [
        {
          types: ["implement"],
          maxConcurrent: 1,
          command: `sh -c 'echo "did-$1"' session`,
          reopen: STAYS_UP,
        },
      ],
      { completionGraceMs: 50 },
    );
    await until(() => board.get(first)!.status === "failed");
    expect(host!.reopen(first)).toBeUndefined();
    await until(() => health(first)?.status === "running");

    // The entry's one slot is free: a reopened terminal works nothing.
    const second = board.dispatch("t-2", "implement");
    await until(() => exited(second));
    expect(output(second)).toContain("did-t-2");

    // That dispatch was a board change over a completed t-1, and the reopened
    // terminal outlived the grace a working session would have got.
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(health(first)?.status).toBe("running");
  });

  test("a run whose session was pruned can still be reopened", async () => {
    reset();
    // Asserted on the recorded log, not the scrollback: with the cap at zero the
    // reopened terminal is itself pruned the moment its command exits.
    const recorded: string[] = [];
    const taskId = board.dispatch("t-1", "implement");
    await startHost(
      [
        {
          types: ["implement"],
          command: `sh -c 'echo first-run' session`,
          reopen: (task) => `echo "again-${task.taskId}"`,
        },
      ],
      { maxFinishedSessions: 0, recordOutput: (_taskId, chunk) => recorded.push(chunk) },
    );
    await until(() => board.get(taskId)!.status === "failed");
    await until(() => !host!.has(taskId));

    expect(host!.reopen(taskId)).toBeUndefined();
    await until(() => recorded.join("").includes(`again-${taskId}`));
  });

  test("a session that dies holding its claim fails the task", async () => {
    reset();
    const gate = join(dir, "gate");
    const taskId = board.dispatch("t-1", "implement");
    await startHost([
      {
        types: ["implement"],
        command: `sh -c 'echo ready; while [ ! -f ${gate} ]; do sleep 0.02; done; exit 9' session`,
      },
    ]);

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));
    writeFileSync(gate, "");

    await until(() => fails.length > 0);
    expect(fails[0]!.taskId).toBe(taskId);
    expect(fails[0]!.reason).toContain("exited with code 9");
    // Settled rather than handed back, and the exited session is kept to read.
    expect(releases).toEqual([]);
    expect(board.get(taskId)!.status).toBe("failed");
    expect(host!.snapshot()).toHaveLength(1);
  });

  // An `onFail` demanding data only the agent could know cannot be satisfied by
  // the host, so the task is left exactly where an unsettled one would be.
  test("a completion the task's own onFail rejects hands the claim back", async () => {
    reset();
    const gate = join(dir, "gate");
    const warnings: string[] = [];
    const taskId = board.dispatch("t-1", "implement");
    await startHost(
      [
        {
          types: ["implement"],
          command: `sh -c 'echo ready; while [ ! -f ${gate} ]; do sleep 0.02; done' session`,
        },
      ],
      {
        warn: (message) => warnings.push(message),
        onFail: () => Promise.reject(new Error("Completion data is invalid.")),
      },
    );

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));
    writeFileSync(gate, "");

    await until(() => releases.length > 0);
    expect(releases[0]!.taskId).toBe(taskId);
    expect(board.get(taskId)!.status).toBe("pending");
    expect(warnings.some((message) => message.includes("could not be failed"))).toBe(true);
  });

  test("a rejected completion for a task that never claimed records nothing", async () => {
    reset();
    const warnings: string[] = [];
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: `sh -c 'echo never-claimed' session` }], {
      warn: (message) => warnings.push(message),
      onFail: () => Promise.reject(new Error("Completion data is invalid.")),
    });

    await until(() => warnings.some((message) => message.includes("could not be failed")));
    // No claim to hand back, so the warning is the whole of it.
    expect(releases).toEqual([]);
    expect(board.get(taskId)!.status).toBe("pending");
  });

  // Shutdown cut the attempt short rather than ending it: the task is waiting to
  // be picked up, and the next boot has an empty attempt list to do it with.
  test("a claim held when the host stops is released, not failed", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: STAYS_UP }]);

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));

    await host!.stop();
    host = undefined;

    expect(fails).toEqual([]);
    expect(releases[0]!.taskId).toBe(taskId);
    expect(board.get(taskId)!.status).toBe("pending");
  });

  // A session's own outcome can land as it is exiting. The host must not race it
  // into a second one over the top.
  test("an outcome landing as the session exits wins, and nothing is appended over it", async () => {
    reset();
    const gate = join(dir, "gate");
    const taskId = board.dispatch("t-1", "implement");
    await startHost([
      {
        types: ["implement"],
        command: `sh -c 'echo ready; while [ ! -f ${gate} ]; do sleep 0.02; done' session`,
      },
    ]);

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));
    board.complete(taskId, "failed");
    writeFileSync(gate, "");

    await until(() => exited(taskId));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(releases).toEqual([]);
    expect(fails).toEqual([]);
  });

  // The reason a session is not left to close itself: an interactive agent sits
  // at its prompt after reporting, and the task it was spawned for is done.
  test("a session whose task reached an outcome is taken down, and what it wrote stays", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: STAYS_UP }], {
      completionGraceMs: 50,
    });

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));
    board.complete(taskId);

    await until(() => exited(taskId));
    // Killed, not settled again: the outcome is already recorded.
    expect(releases).toEqual([]);
    expect(fails).toEqual([]);
    // The corpse is the interesting part — still listed, still readable.
    expect(host!.snapshot()).toHaveLength(1);
    expect(output(taskId)).toContain("ready");
  });

  // The outcome is not the session's last act: an agent may still be writing
  // its closing summary.
  test("a completed task's session gets the grace before it is taken down", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: STAYS_UP }], {
      completionGraceMs: 1_000,
    });

    await until(() => output(taskId).includes("ready"));
    board.claim(taskId, sessionOrigin(taskId));
    const completedAt = Date.now();
    board.complete(taskId);

    expect(health(taskId)?.status).toBe("running");
    await until(() => exited(taskId));
    expect(Date.now() - completedAt).toBeGreaterThanOrEqual(1_000);
  });

  test("the capacity a completed task's session held comes back", async () => {
    reset();
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "implement");
    await startHost([{ types: ["implement"], maxConcurrent: 1, command: STAYS_UP }], {
      completionGraceMs: 50,
    });

    await until(() => output("t-1").includes("ready"));
    expect(health("t-2")).toBeUndefined();

    board.claim("t-1", sessionOrigin("t-1"));
    board.complete("t-1");

    // The waiting task takes the freed slot, and it is a new session, not a
    // second run of the one that just ended.
    await until(() => health("t-2")?.status === "running");
    expect(exited("t-1")).toBe(true);
  });

  // A human took the task first; the session's claim failed and it exited. The
  // task is theirs, not this host's to settle.
  test("a task claimed by someone else is left alone", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    await startHost([{ types: ["implement"], command: "sleep 0.1" }]);

    await until(() => host!.has(taskId));
    board.claim(taskId, "worker-loop");

    await until(() => exited(taskId));
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(releases).toEqual([]);
    expect(fails).toEqual([]);
    expect(board.get(taskId)!.claimedBy).toBe("worker-loop");
  });

  test("boot sweep releases a running task claimed by a session with no PTY", async () => {
    reset();
    const taskId = board.dispatch("t-1", "implement");
    board.claim(taskId, sessionOrigin(taskId));
    const other = board.dispatch("t-2", "implement");
    board.claim(other, "worker-loop");

    await startHost([{ types: ["implement"], command: "true" }]);

    expect(releases).toEqual([
      { taskId, reason: expect.stringContaining("did not survive") },
    ]);
    // A claim this host did not make is not its to hand back.
    expect(board.get(other)!.status).toBe("running");
  });

  test("stop terminates every session and leaves no surviving child", async () => {
    reset();
    const pidFile = join(dir, "pid");
    board.dispatch("t-1", "implement");
    await startHost([
      { types: ["implement"], command: `echo $$ > ${pidFile}; exec sleep 100` },
    ]);
    await until(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "");
    const pid = Number(readFileSync(pidFile, "utf8").trim());

    await host!.stop();
    host = undefined;

    await until(() => !alive(pid));
  });

  test("a finished session is kept until its task is done and the cap is exceeded", async () => {
    reset();
    board.dispatch("t-1", "implement");
    board.dispatch("t-2", "implement");
    board.dispatch("t-3", "implement");
    // Nothing recorded for the ends, so which sessions are droppable is the
    // completions this test drives and nothing else.
    await startHost([{ types: ["implement"], command: "true" }], {
      maxFinishedSessions: 2,
      onFail: async () => {},
    });

    await until(() => host!.snapshot().length === 3 && host!.snapshot().every(isExited));
    // Over the cap, but no task is done yet, so nothing is dropped.
    expect(host!.snapshot().map((s) => s.taskId)).toEqual(["t-1", "t-2", "t-3"]);

    board.complete("t-1");
    board.complete("t-2");
    await until(() => host!.snapshot().length === 2);
    // Only as many as the excess, oldest first — and only ones whose task is done.
    expect(host!.snapshot().map((s) => s.taskId)).toEqual(["t-2", "t-3"]);
  });

  // Recorded straight from the terminal, so it is the same bytes.
  describe("recorded output", () => {
    test("is everything the terminal showed, plus how the session ended", async () => {
      reset();
      const recorded: string[] = [];
      const taskId = board.dispatch("t-1", "implement");
      await startHost([{ types: ["implement"], command: "echo working" }], {
        recordOutput: (id, chunk) => {
          expect(id).toBe(taskId);
          recorded.push(chunk);
        },
      });

      await until(() => exited(taskId) && recorded.join("").includes("exited with code"));
      const log = recorded.join("");
      // The echo first: output alone leaves a reader guessing what produced it.
      expect(log).toContain(`$ echo working ${taskId}`);
      expect(log).toContain("working");
      expect(log).toContain("[orchid] session exited with code 0");
      expect(log.indexOf("working")).toBeLessThan(log.indexOf("exited with code"));
      expect(log).toBe(output(taskId) + note("session exited with code 0"));
    });

    test("says so when the session could not start at all", async () => {
      reset();
      const recorded: string[] = [];
      board.dispatch("t-1", "implement");
      await startHost([{ types: ["implement"], command: () => "" }], {
        warn: () => {},
        recordOutput: (_id, chunk) => recorded.push(chunk),
      });

      await until(() => recorded.join("").includes("exited with code"));
      expect(recorded.join("")).toContain("[orchid] session could not start:");
    });
  });
});

// The host's own line in a recorded log, as `session-host.ts` formats it.
function note(text: string): string {
  return `\x1b[2m[orchid] ${text}\x1b[0m\r\n`;
}

function isExited(session: { status: string }): boolean {
  return session.status === "exited";
}

// Signal 0 probes for existence; a reaped child is gone. Polled rather than
// asserted once: the kill returns before the kernel has reaped every child.
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}
