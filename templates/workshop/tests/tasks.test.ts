import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  app,
  appended,
  dispatch,
  expectEvent,
  expectProjection,
  expectRejected,
  state,
  steps,
  type TestStep,
} from "stelisjs/testing";
import {
  AbortRebase,
  CommitTask,
  CreateTask,
  DeleteTask,
  EndTurn,
  ImplementTask,
  MergeTask,
  PreviewTask,
  ReadRepository,
  RebaseTask,
  ReopenImplementation,
  ReopenWithPrompt,
  ResolveConflict,
  WriteTask,
} from "../commands/commands.ts";
import { RunFailed } from "stelisjs/events";
import { openClaude, tasks } from "../events/projection.ts";
import { commitWip, git, isClean, rebaseInProgress, revParse } from "../git/git.ts";
import { workshop } from "../config.ts";
import { previewCommand } from "../workflows/preview.ts";
import { rebaseCommand } from "../workflows/rebase.ts";
import { claude, commitPrompt, rejectedCommitPrompt, resolvePrompt } from "../workshop.ts";

async function commitIn(cwd: string, file: string, subject: string) {
  writeFileSync(join(cwd, file), `${subject}\n`);
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "--quiet", "-m", subject]);
}

async function implemented(taskId: string, prompt: string) {
  steps(() => ({ exitCode: 0 }));
  await dispatch(CreateTask, { taskId });
  await dispatch(ImplementTask, { taskId, prompt });
}

async function landed(taskId: string, file: string, subject: string) {
  await commitIn(state(tasks).tasks[taskId]!.worktree!, file, subject);
  await dispatch(MergeTask, { taskId });
}

describe("a task", () => {
  it("keeps what is written before it is implemented", async () => {
    await dispatch(CreateTask, { taskId: "task-30" });
    await dispatch(WriteTask, { taskId: "task-30", prompt: "Add a log" });
    await dispatch(WriteTask, { taskId: "task-30", prompt: "# Add a login page\n\nWith email." });
    expectProjection(tasks, {
      tasks: {
        "task-30": {
          status: "new",
          title: "Add a login page",
          prompt: "# Add a login page\n\nWith email.",
        },
      },
    });
  });

  it("is written only until it is implemented", async () => {
    await implemented("task-31", "Done");
    await expectRejected(WriteTask, { taskId: "task-31", prompt: "More" }, /already/);
    expectProjection(tasks, { tasks: { "task-31": { prompt: "Done" } } });
  });

  it("implements its prompt with claude in its own worktree", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateTask, { taskId: "task-1" });
    await dispatch(ImplementTask, { taskId: "task-1", prompt: "Add a login page\n\nWith email." });

    expectProjection(tasks, {
      tasks: {
        "task-1": {
          status: "implemented",
          title: "Add a login page",
          branch: "task/task-1-add-a-login-page",
          finished: true,
        },
      },
    });
    const [step] = ran;
    expect(step?.command).toBe(
      claude(workshop.url, "--session-id", step?.runId ?? "", "Add a login page\n\nWith email."),
    );
    expect(step?.cwd).toBe(`${workshop.worktreeRoot}/task-1-add-a-login-page`);
    expect(existsSync(step!.cwd!)).toBe(true);
    expect((await git(step!.cwd!, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(
      "task/task-1-add-a-login-page",
    );
  });

  it("starts claude with the chosen model, effort and permission mode", async () => {
    const options = { model: "opus", effort: "high", permissionMode: "acceptEdits" } as const;
    const flags = ["--model", "opus", "--effort", "high", "--permission-mode", "acceptEdits"];
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateTask, { taskId: "task-32" });
    await dispatch(ImplementTask, { taskId: "task-32", prompt: "Choose", claude: options });
    await dispatch(ReopenImplementation, { taskId: "task-32", newSession: false });

    const [first, second] = ran;
    const sessionId = first?.runId ?? "";
    expect(first?.command).toBe(
      claude(workshop.url, ...flags, "--session-id", sessionId, "Choose"),
    );
    expect(second?.command).toBe(claude(workshop.url, ...flags, "--resume", sessionId));
    expectProjection(tasks, { tasks: { "task-32": { claude: options } } });
  });

  it("is implemented once", async () => {
    steps(() => ({}));
    await dispatch(CreateTask, { taskId: "task-2" });
    await dispatch(ImplementTask, { taskId: "task-2", prompt: "Once" });
    await expectRejected(ImplementTask, { taskId: "task-2", prompt: "Twice" }, /already/);
  });

  it("reopens claude in the same session once it exited", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 143 };
    });
    await dispatch(CreateTask, { taskId: "task-4" });
    await dispatch(ImplementTask, { taskId: "task-4", prompt: "Reopen me" });
    await dispatch(ReopenImplementation, { taskId: "task-4", newSession: false });

    const [first, second] = ran;
    expect(second?.command).toBe(claude(workshop.url, "--resume", first?.runId ?? ""));
    expect(second?.cwd).toBe(first?.cwd);
    expectProjection(tasks, {
      tasks: { "task-4": { status: "implemented", runId: second?.runId, sessionId: first?.runId } },
    });
  });

  it("starts a new claude session with the prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 1 };
    });
    await dispatch(CreateTask, { taskId: "task-5" });
    await dispatch(ImplementTask, { taskId: "task-5", prompt: "Again" });
    await dispatch(ReopenImplementation, { taskId: "task-5", newSession: true });

    const [, second] = ran;
    expect(second?.command).toBe(
      claude(workshop.url, "--session-id", second?.runId ?? "", "Again"),
    );
    expectProjection(tasks, { tasks: { "task-5": { sessionId: second?.runId } } });
  });

  it("reopens only a finished task", async () => {
    await dispatch(CreateTask, { taskId: "task-6" });
    await expectRejected(
      ReopenImplementation,
      { taskId: "task-6", newSession: false },
      /not implemented/,
    );
  });

  it("stops a running claude and resumes its session with a new prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateTask, { taskId: "task-7" });
    await dispatch(ImplementTask, { taskId: "task-7", prompt: "Start" });
    const sessionId = await vi.waitFor(() => state(tasks).tasks["task-7"]!.sessionId!);

    await dispatch(ReopenWithPrompt, { taskId: "task-7", stage: "implementer", prompt: "Go on" });

    await vi.waitFor(() => expect(ran).toHaveLength(2));
    const [first, second] = ran;
    expectEvent(RunFailed, { runId: first?.runId });
    expect(second?.command).toBe(claude(workshop.url, "--resume", sessionId, "Go on"));
    expect(second?.cwd).toBe(first?.cwd);
    expectProjection(tasks, {
      tasks: {
        "task-7": { status: "implementing", runId: second?.runId, sessionId, exit: undefined },
      },
    });
  });

  it("resumes an exited claude with a new prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 143 };
    });
    await dispatch(CreateTask, { taskId: "task-8" });
    await dispatch(ImplementTask, { taskId: "task-8", prompt: "Start" });
    await dispatch(ReopenImplementation, { taskId: "task-8", newSession: false });
    const [first, second] = ran;
    expect(second?.runId).not.toBe(first?.runId);

    await dispatch(ReopenWithPrompt, { taskId: "task-8", stage: "implementer", prompt: "Go on" });

    const [, , third] = ran;
    expect(third?.command).toBe(claude(workshop.url, "--resume", first?.runId ?? "", "Go on"));
    expectProjection(tasks, {
      tasks: { "task-8": { status: "implemented", runId: third?.runId, sessionId: first?.runId } },
    });
  });

  it("reopens the implementer with a prompt only once it has started", async () => {
    await dispatch(CreateTask, { taskId: "task-9" });
    await expectRejected(
      ReopenWithPrompt,
      { taskId: "task-9", stage: "implementer", prompt: "Go on" },
      /not being implemented/,
    );
  });

  it("is implemented when claude ends its turn, and keeps claude open", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateTask, { taskId: "task-18" });
    await dispatch(ImplementTask, { taskId: "task-18", prompt: "Stay open" });
    const sessionId = await vi.waitFor(() => state(tasks).tasks["task-18"]!.sessionId!);

    await dispatch(EndTurn, { session_id: sessionId });

    await vi.waitFor(() =>
      expectProjection(tasks, {
        tasks: { "task-18": { status: "implemented", finished: true, exit: undefined } },
      }),
    );
    const task = state(tasks).tasks["task-18"]!;
    expect(openClaude(task)).toBe(task.runId);
    await expectRejected(
      ReopenImplementation,
      { taskId: "task-18", newSession: false },
      /still open/,
    );

    await dispatch(EndTurn, { session_id: sessionId });
    expectProjection(tasks, { tasks: { "task-18": { status: "implemented", exit: undefined } } });
  });

  it("stops claude once the task is merged", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateTask, { taskId: "task-26" });
    await dispatch(ImplementTask, { taskId: "task-26", prompt: "Land me" });
    const sessionId = await vi.waitFor(() => state(tasks).tasks["task-26"]!.sessionId!);
    await commitIn(state(tasks).tasks["task-26"]!.worktree!, "landed.md", "feat: land");
    await dispatch(EndTurn, { session_id: sessionId });

    await dispatch(MergeTask, { taskId: "task-26" });

    await vi.waitFor(() =>
      expectProjection(tasks, {
        tasks: {
          "task-26": {
            status: "merged",
            finished: true,
            exit: { finished: false, reason: "The task is merged." },
          },
        },
      }),
    );
    expect(openClaude(state(tasks).tasks["task-26"]!)).toBeUndefined();
  });

  it("records a failed run's exit code", async () => {
    steps(() => {
      throw new Error("exit 1");
    });
    await dispatch(CreateTask, { taskId: "task-3" });
    await dispatch(ImplementTask, { taskId: "task-3", prompt: "Fail" });
    expectProjection(tasks, {
      tasks: { "task-3": { status: "implemented", finished: false, exit: { reason: "exit 1" } } },
    });
  });
});

describe("a subtask", () => {
  it("branches off its parent's branch and merges into it", async () => {
    await implemented("task-40", "Parent");
    const parent = state(tasks).tasks["task-40"]!;
    await commitIn(parent.worktree!, "parent.md", "feat: parent work");
    const tip = await revParse(parent.worktree!, "HEAD");

    await dispatch(CreateTask, { taskId: "task-41", parent: "task-40" });
    await dispatch(ImplementTask, { taskId: "task-41", prompt: "Child" });
    const child = state(tasks).tasks["task-41"]!;
    expect(child.base).toBe(tip);
    expect(await revParse(child.worktree!, "HEAD")).toBe(tip);

    await landed("task-41", "child.md", "feat: child work");

    const merged = await revParse(parent.worktree!, "HEAD");
    expect(merged).not.toBe(tip);
    expectProjection(tasks, {
      tasks: { "task-41": { status: "merged", parent: "task-40", merge: { sha: merged } } },
    });
    expect(await git(parent.worktree!, ["log", "-1", "--format=%s"])).toContain("child work");
    expect(await git(workshop.target, ["log", "--format=%s", "main"])).not.toContain("child");
  });

  it("branches off a chosen trunk commit", async () => {
    const start = (await dispatch(ReadRepository, {})).commits.at(-1)!.sha;
    await commitIn(workshop.target, "later.md", "feat: later");
    await dispatch(CreateTask, { taskId: "task-42", base: start });
    expectProjection(tasks, { tasks: { "task-42": { status: "new", base: start } } });

    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementTask, { taskId: "task-42", prompt: "From the start" });
    const task = state(tasks).tasks["task-42"]!;
    expect(task.base).toBe(start);
    expect(await revParse(task.worktree!, "HEAD")).toBe(start);
  });

  it("merges into the trunk once its parent is merged", async () => {
    await implemented("task-43", "Parent lands");
    await dispatch(CreateTask, { taskId: "task-44", parent: "task-43" });
    await landed("task-43", "landed.md", "feat: parent landed");

    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementTask, { taskId: "task-44", prompt: "Child after" });
    await landed("task-44", "after.md", "feat: child after");

    const merged = await revParse(workshop.target, "main");
    expectProjection(tasks, {
      tasks: { "task-44": { status: "merged", merge: { sha: merged } } },
    });
    expect(await git(workshop.target, ["log", "-1", "--format=%s", "main"])).toContain(
      "child after",
    );
  });

  it("needs a parent with a branch that is not merged yet", async () => {
    await dispatch(CreateTask, { taskId: "task-45" });
    await expectRejected(CreateTask, { taskId: "task-46", parent: "task-45" }, /no branch/);
    await implemented("task-47", "Merged parent");
    await landed("task-47", "done.md", "feat: done");
    await expectRejected(CreateTask, { taskId: "task-48", parent: "task-47" }, /merged/);
  });

  it("keeps its parent from being deleted", async () => {
    await implemented("task-49", "Keep parent");
    await dispatch(CreateTask, { taskId: "task-50", parent: "task-49" });
    await expectRejected(DeleteTask, { taskId: "task-49" }, /subtasks/);
    await dispatch(DeleteTask, { taskId: "task-50" });
    await dispatch(DeleteTask, { taskId: "task-49" });
    expect(state(tasks).tasks["task-49"]).toBeUndefined();
  });
});

describe("previewing a task", () => {
  it("runs the start command in the worktree", async () => {
    await implemented("task-21", "Preview me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(PreviewTask, { taskId: "task-21" });

    const [step] = ran;
    expect(step?.command).toBe(previewCommand(workshop));
    expect(step?.command).toMatch(/scripts\/preview\.ts .*\/preview 'pnpm install && pnpm start'$/);
    expect(step?.cwd).toBe(state(tasks).tasks["task-21"]!.worktree);
    expectProjection(tasks, {
      tasks: {
        "task-21": {
          status: "implemented",
          preview: { runId: step?.runId, running: false, finished: true },
        },
      },
    });
  });

  it("records how the preview stopped", async () => {
    await implemented("task-22", "Stop me");
    steps(() => {
      throw new Error("exit 130");
    });
    await dispatch(PreviewTask, { taskId: "task-22" });
    expectProjection(tasks, {
      tasks: {
        "task-22": { preview: { running: false, finished: false, reason: "exit 130" } },
      },
    });
  });

  it("previews only a task with a worktree", async () => {
    await dispatch(CreateTask, { taskId: "task-23" });
    await expectRejected(PreviewTask, { taskId: "task-23" }, /no worktree/);
  });

  it("previews while claude is still implementing", async () => {
    steps((step) => (step.workflow === "implement" ? new Promise(() => {}) : { exitCode: 0 }));
    await dispatch(CreateTask, { taskId: "task-26" });
    await dispatch(ImplementTask, { taskId: "task-26", prompt: "Preview early" });
    await dispatch(PreviewTask, { taskId: "task-26" });
    expectProjection(tasks, {
      tasks: { "task-26": { status: "implementing", preview: { running: false, finished: true } } },
    });
  });

  it("merges while the preview runs", async () => {
    await implemented("task-24", "Busy preview");
    let stop = () => {};
    steps((step) =>
      step.workflow === "preview"
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : new Promise(() => {}),
    );
    await dispatch(PreviewTask, { taskId: "task-24" });
    await vi.waitFor(() => expect(state(tasks).tasks["task-24"]?.preview?.runId).toBeDefined());
    await landed("task-24", "busy.md", "feat: busy");
    expectProjection(tasks, {
      tasks: { "task-24": { status: "merged", preview: { running: true } } },
    });
    stop();
  });

  it("keeps the preview running while claude is reopened", async () => {
    await implemented("task-25", "Reopen under preview");
    let stop = () => {};
    steps((step) =>
      step.workflow === "preview"
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : { exitCode: 0 },
    );
    await dispatch(PreviewTask, { taskId: "task-25" });
    const runId = await vi.waitFor(() => state(tasks).tasks["task-25"]!.preview!.runId!);
    await dispatch(ReopenImplementation, { taskId: "task-25", newSession: false });
    expectProjection(tasks, {
      tasks: { "task-25": { status: "implemented", preview: { runId, running: true } } },
    });
    stop();
  });

  it("restarts the preview in place of the one still running", async () => {
    await implemented("task-27", "Restart me");
    let stopFirst = () => {};
    steps(() => new Promise((_, reject) => (stopFirst = () => reject(new Error("exit 143")))));
    await dispatch(PreviewTask, { taskId: "task-27" });
    const first = await vi.waitFor(() => state(tasks).tasks["task-27"]!.preview!.runId!);
    steps(() => ({ exitCode: 0 }));
    await dispatch(PreviewTask, { taskId: "task-27" });
    const second = state(tasks).tasks["task-27"]!.preview!.runId;
    expect(second).not.toBe(first);
    stopFirst();
    await vi.waitFor(() => expectEvent(RunFailed, { runId: first }));
    expectProjection(tasks, {
      tasks: { "task-27": { preview: { runId: second, running: false, finished: true } } },
    });
  });
});

const shell = promisify(execFile);

const WAIT = { timeout: 10_000 };

function rebaseSteps(
  resolver: (step: TestStep) => Promise<Record<string, unknown>> = () => new Promise(() => {}),
): TestStep[] {
  const ran: TestStep[] = [];
  steps(async (step) => {
    ran.push(step);
    if (step.workflow !== "rebase") return resolver(step);
    try {
      await shell("/bin/sh", ["-c", step.command], { cwd: step.cwd });
      return { exitCode: 0 };
    } catch {
      throw new Error("exit 1");
    }
  });
  return ran;
}

const rebased = (taskId: string) =>
  vi.waitFor(() => {
    const task = state(tasks).tasks[taskId]!;
    expect(task.status).toBe("implemented");
    expect(task.rebase?.sha ?? task.rebase?.reason).toBeDefined();
    return task;
  }, WAIT);

async function conflicted(taskId: string, prompt: string) {
  await implemented(taskId, prompt);
  const { worktree = "" } = state(tasks).tasks[taskId]!;
  const file = `${taskId}.md`;
  await commitIn(worktree, file, `feat: ${taskId} on the branch`);
  await commitIn(workshop.target, file, `feat: ${taskId} on main`);
  const tip = await revParse(worktree, "HEAD");
  const ran = rebaseSteps();
  await dispatch(RebaseTask, { taskId });
  const sessionId = await vi.waitFor(() => {
    const task = state(tasks).tasks[taskId]!;
    expect(task.rebase?.resolver?.sessionId).toBeDefined();
    return task.rebase!.resolver!.sessionId!;
  }, WAIT);
  return { ran, worktree, file, tip, sessionId };
}

describe("rebasing a task", () => {
  it("fetches and rebases the branch onto main", async () => {
    await implemented("task-60", "Rebase onto trunk");
    const { worktree = "" } = state(tasks).tasks["task-60"]!;
    await commitIn(worktree, "rebase-branch.md", "feat: rebase branch");
    await commitIn(workshop.target, "rebase-main.md", "feat: rebase main");
    const ran = rebaseSteps();

    await dispatch(RebaseTask, { taskId: "task-60" });
    const task = await rebased("task-60");

    const main = await revParse(workshop.target, "main");
    const head = await revParse(worktree, "HEAD");
    expect(ran[0]?.command).toBe(rebaseCommand(workshop, "main"));
    expect(ran[0]?.cwd).toBe(worktree);
    expect(await revParse(worktree, "HEAD~1")).toBe(main);
    expect(task.base).toBe(main);
    expectProjection(tasks, {
      tasks: { "task-60": { rebase: { onto: "main", sha: head, exit: { finished: true } } } },
    });
    expect(ran).toHaveLength(1);
  });

  it("rebases a subtask onto its parent's branch", async () => {
    await implemented("task-61", "Rebase parent");
    await dispatch(CreateTask, { taskId: "task-62", parent: "task-61" });
    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementTask, { taskId: "task-62", prompt: "Rebase child" });
    const parent = state(tasks).tasks["task-61"]!;
    await commitIn(parent.worktree!, "rebase-parent.md", "feat: parent moved on");
    rebaseSteps();

    await dispatch(RebaseTask, { taskId: "task-62" });
    const child = await rebased("task-62");

    expect(child.rebase?.onto).toBe(parent.branch);
    expect(await revParse(child.worktree!, "HEAD")).toBe(await revParse(parent.worktree!, "HEAD"));
  });

  it("hands conflicts to claude and finishes when its turn ends without a rebase in progress", async () => {
    const { ran, worktree, file, sessionId } = await conflicted("task-63", "Clash");
    const resolver = ran[1]!;
    expect(resolver.workflow).toBe("resolve");
    expect(resolver.cwd).toBe(worktree);
    expect(resolver.command).toBe(
      claude(workshop.url, "--session-id", resolver.runId, resolvePrompt("Clash", "main")),
    );
    expectProjection(tasks, {
      tasks: { "task-63": { status: "resolving", rebase: { exit: { finished: false } } } },
    });
    await expectRejected(CommitTask, { taskId: "task-63" }, /not implemented/);

    await dispatch(EndTurn, { session_id: sessionId });
    expect(await rebaseInProgress(worktree)).toBe(true);
    expectProjection(tasks, { tasks: { "task-63": { status: "resolving" } } });

    writeFileSync(join(worktree, file), "both\n");
    await git(worktree, ["add", file]);
    await git(worktree, ["-c", "core.editor=true", "rebase", "--continue"]);
    await dispatch(EndTurn, { session_id: sessionId });
    const task = await rebased("task-63");

    expect(await revParse(worktree, "HEAD~1")).toBe(await revParse(workshop.target, "main"));
    expect(task.rebase?.sha).toBe(await revParse(worktree, "HEAD"));
    expect(task.rebase?.resolver?.exit).toMatchObject({ reason: "The rebase is over." });
  });

  it("aborts a rebase stopped on conflicts", async () => {
    const { worktree, tip } = await conflicted("task-64", "Abort clash");

    await dispatch(AbortRebase, { taskId: "task-64" });

    expectProjection(tasks, {
      tasks: {
        "task-64": {
          status: "implemented",
          rebase: {
            sha: undefined,
            reason: "The rebase was aborted.",
            resolver: { exit: { reason: "The rebase was aborted." } },
          },
        },
      },
    });
    expect(await rebaseInProgress(worktree)).toBe(false);
    expect(await revParse(worktree, "HEAD")).toBe(tip);
  });

  it("starts the resolver again once it exited", async () => {
    const exits = [() => Promise.reject(new Error("exit 1")), () => new Promise(() => {})];
    await implemented("task-65", "Resolve twice");
    const { worktree = "" } = state(tasks).tasks["task-65"]!;
    await commitIn(worktree, "task-65.md", "feat: twice on the branch");
    await commitIn(workshop.target, "task-65.md", "feat: twice on main");
    const ran = rebaseSteps(() => exits.shift()!() as Promise<Record<string, unknown>>);
    await dispatch(RebaseTask, { taskId: "task-65" });
    await vi.waitFor(
      () =>
        expectProjection(tasks, {
          tasks: {
            "task-65": {
              status: "resolving",
              rebase: { resolver: { exit: { reason: "exit 1" } } },
            },
          },
        }),
      WAIT,
    );

    await dispatch(ResolveConflict, { taskId: "task-65" });

    await vi.waitFor(() => expect(ran).toHaveLength(3));
    expectProjection(tasks, {
      tasks: { "task-65": { rebase: { resolver: { runId: ran[2]!.runId, exit: undefined } } } },
    });
    await expectRejected(ResolveConflict, { taskId: "task-65" }, /still open/);
  });

  it("rebases only an implemented task", async () => {
    await dispatch(CreateTask, { taskId: "task-66" });
    await expectRejected(RebaseTask, { taskId: "task-66" }, /not implemented/);
    await expectRejected(AbortRebase, { taskId: "task-66" }, /no rebase stopped/);
  });

  it("rebases onto the trunk's upstream when it is ahead", async () => {
    const clone = join(mkdtempSync(join(tmpdir(), "workshop-clone-")), "app");
    await git(tmpdir(), ["clone", "--quiet", workshop.target, clone]);
    await git(clone, ["switch", "--quiet", "-c", "work"]);
    await commitIn(clone, "upstream-work.md", "feat: work in the clone");
    await commitIn(workshop.target, "upstream-main.md", "feat: upstream moved on");

    await shell("/bin/sh", ["-c", rebaseCommand(workshop, "main")], { cwd: clone });

    expect(await revParse(clone, "HEAD~1")).toBe(await revParse(workshop.target, "main"));
    expect(await revParse(clone, "main")).not.toBe(await revParse(workshop.target, "main"));
  });
});

async function implementing(taskId: string, prompt: string) {
  steps(() => new Promise(() => {}));
  await dispatch(CreateTask, { taskId });
  await dispatch(ImplementTask, { taskId, prompt });
  return vi.waitFor(() => {
    const task = state(tasks).tasks[taskId]!;
    expect(task.sessionId).toBeDefined();
    return { worktree: task.worktree!, sessionId: task.sessionId!, base: task.base! };
  });
}

async function wipped(taskId: string, prompt: string) {
  const started = await implementing(taskId, prompt);
  writeFileSync(join(started.worktree, `${taskId}.md`), `${prompt}\n`);
  await dispatch(EndTurn, { session_id: started.sessionId });
  await vi.waitFor(() => expect(state(tasks).tasks[taskId]!.wip).toHaveLength(1), WAIT);
  return started;
}

const commitSession = (taskId: string) =>
  vi.waitFor(() => {
    const { commit } = state(tasks).tasks[taskId]!;
    expect(openClaude(commit)).toBeDefined();
    return commit!.sessionId!;
  }, WAIT);

const commitOf = (taskId: string) =>
  vi.waitFor(() => {
    const task = state(tasks).tasks[taskId]!;
    expect(task.status).toBe("implemented");
    expect(task.commit?.sha).toBeDefined();
    return task.commit!;
  }, WAIT);

const staged = async (worktree: string) =>
  (await git(worktree, ["diff", "--cached", "--name-only"])).trim().split("\n");

describe("committing a task", () => {
  it("commits each of claude's turns as wip, without hooks", async () => {
    const hooks = mkdtempSync(join(tmpdir(), "workshop-hooks-"));
    writeFileSync(join(hooks, "pre-commit"), "#!/bin/sh\nexit 1\n", { mode: 0o755 });
    await git(workshop.target, ["config", "core.hooksPath", hooks]);
    try {
      const { worktree } = await wipped("task-70", "Add a menu");

      const task = state(tasks).tasks["task-70"]!;
      expect(task.wip).toEqual([await revParse(worktree, "HEAD")]);
      expect(await git(worktree, ["log", "-1", "--format=%s"])).toBe("wip\n");
      expect(await isClean(worktree)).toBe(true);
      expectProjection(tasks, {
        tasks: { "task-70": { status: "implemented", commit: undefined } },
      });
      expect(openClaude(task)).toBeDefined();
    } finally {
      await git(workshop.target, ["config", "--unset", "core.hooksPath"]);
    }
  });

  it("leaves a turn that changed nothing uncommitted", async () => {
    const { sessionId } = await implementing("task-71", "Change nothing");

    await dispatch(EndTurn, { session_id: sessionId });
    await app().settled();

    expect(appended().map((entry) => entry.type)).not.toContain("WipCommitted");
    expectProjection(tasks, { tasks: { "task-71": { status: "implemented", wip: undefined } } });
  });

  it("undoes the wip commits and has claude commit their staged changes", async () => {
    const { worktree, base } = await wipped("task-72", "Add a footer bar");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });

    await dispatch(CommitTask, { taskId: "task-72" });
    const session = await commitSession("task-72");

    const [step] = ran;
    expect(step?.command).toBe(
      claude(
        workshop.url,
        "--model",
        "sonnet",
        "--session-id",
        session,
        commitPrompt("Add a footer bar", "main"),
      ),
    );
    expect(step?.cwd).toBe(worktree);
    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await staged(worktree)).toEqual(["task-72.md"]);
    expectProjection(tasks, { tasks: { "task-72": { status: "committing", wip: [] } } });

    await git(worktree, ["commit", "--quiet", "-m", "feat: add a footer bar"]);
    await dispatch(EndTurn, { session_id: session });
    const commit = await commitOf("task-72");

    expect(commit).toMatchObject({
      runId: step?.runId,
      sha: await revParse(worktree, "HEAD"),
      exit: { reason: "The work is committed." },
    });
    expect(await revParse(worktree, "HEAD~1")).toBe(base);
  });

  it("reopens the implementer with what the commit's claude reported, and commits again after its turn", async () => {
    const { worktree, sessionId, base } = await wipped("task-73", "Lint me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CommitTask, { taskId: "task-73" });
    const first = await commitSession("task-73");

    await dispatch(EndTurn, {
      session_id: first,
      last_assistant_message: "pre-commit: lint failed",
    });

    await vi.waitFor(() => expect(ran).toHaveLength(2), WAIT);
    const [committer, reopened] = ran;
    expectEvent(RunFailed, { runId: committer?.runId });
    expect(reopened?.command).toBe(
      claude(workshop.url, "--resume", sessionId, rejectedCommitPrompt("pre-commit: lint failed")),
    );
    expectProjection(tasks, {
      tasks: {
        "task-73": {
          status: "implementing",
          runId: reopened?.runId,
          sessionId,
          commit: { rejected: "pre-commit: lint failed", exit: { reason: "The commit failed." } },
        },
      },
    });

    writeFileSync(join(worktree, "task-73.md"), "Linted\n");
    await dispatch(EndTurn, { session_id: sessionId });
    const second = await commitSession("task-73");

    expect(second).not.toBe(first);
    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await staged(worktree)).toEqual(["task-73.md"]);
    await git(worktree, ["commit", "--quiet", "-m", "feat: lint me"]);
    await dispatch(EndTurn, { session_id: second });
    const commit = await commitOf("task-73");

    expect(commit.rejected).toBeUndefined();
    expect(await revParse(worktree, "HEAD")).toBe(commit.sha);
  });

  it("commits only an implemented task with something to commit", async () => {
    await dispatch(CreateTask, { taskId: "task-12" });
    await expectRejected(CommitTask, { taskId: "task-12" }, /not implemented/);
    await implemented("task-74", "Nothing to commit");
    await expectRejected(CommitTask, { taskId: "task-74" }, /nothing to commit/);
  });
});

describe("merging a task", () => {
  it("merges the committed branch into main", async () => {
    await implemented("task-7", "Add a page");
    const { worktree = "" } = state(tasks).tasks["task-7"]!;
    await commitIn(worktree, "page.md", "feat: add a page");
    const head = await revParse(worktree, "HEAD");

    await dispatch(MergeTask, { taskId: "task-7" });

    expect(await revParse(workshop.target, "main")).toBe(head);
    expectProjection(tasks, {
      tasks: { "task-7": { status: "merged", merge: { head, sha: head } } },
    });
    const repository = await dispatch(ReadRepository, {});
    expect(repository.commits.map((commit) => commit.subject)).toContain("feat: add a page");
  });

  it("merges by a merge commit when main moved on", async () => {
    await implemented("task-8", "Add a footer");
    await commitIn(workshop.target, "header.md", "feat: add a header");
    await landed("task-8", "footer.md", "feat: add a footer");

    const merged = await revParse(workshop.target, "main");
    const head = await revParse(workshop.target, "task/task-8-add-a-footer");
    expect(head).not.toBe(merged);
    expectProjection(tasks, {
      tasks: { "task-8": { status: "merged", merge: { head, sha: merged } } },
    });
    const log = (await git(workshop.target, ["log", "-3", "--format=%s"])).trim().split("\n");
    expect(log[0]).toMatch(/^Merge branch 'task\/task-8-add-a-footer'/);
    expect(log.slice(1)).toEqual(
      expect.arrayContaining(["feat: add a footer", "feat: add a header"]),
    );
  });

  it("stays implemented when the merge fails", async () => {
    await implemented("task-20", "Conflict");
    await commitIn(workshop.target, "conflict.md", "feat: trunk version");
    await landed("task-20", "conflict.md", "feat: task version");

    expectProjection(tasks, {
      tasks: {
        "task-20": {
          status: "implemented",
          merge: { sha: undefined, reason: expect.stringMatching(/merge/) },
        },
      },
    });
    expect(await isClean(workshop.target)).toBe(true);
  });

  it("merges only a clean worktree with commits on the branch", async () => {
    await implemented("task-9", "Nothing yet");
    await dispatch(MergeTask, { taskId: "task-9" });
    expectProjection(tasks, {
      tasks: {
        "task-9": {
          status: "implemented",
          merge: { reason: expect.stringMatching(/Nothing was committed/) },
        },
      },
    });

    writeFileSync(join(state(tasks).tasks["task-9"]!.worktree!, "dirty.md"), "dirty\n");
    await dispatch(MergeTask, { taskId: "task-9" });
    expectProjection(tasks, {
      tasks: { "task-9": { merge: { reason: expect.stringMatching(/uncommitted/) } } },
    });
  });

  it("merges no wip commits", async () => {
    await implemented("task-75", "Still wip");
    const { worktree = "" } = state(tasks).tasks["task-75"]!;
    writeFileSync(join(worktree, "wip.md"), "wip\n");
    await commitWip(worktree);

    await dispatch(MergeTask, { taskId: "task-75" });

    expectProjection(tasks, {
      tasks: {
        "task-75": {
          status: "implemented",
          merge: { reason: expect.stringMatching(/wip commits/) },
        },
      },
    });
  });

  it("merges only an implemented task", async () => {
    await dispatch(CreateTask, { taskId: "task-11" });
    await expectRejected(MergeTask, { taskId: "task-11" }, /not implemented/);
  });
});

const branches = async () =>
  (await git(workshop.target, ["branch", "--format=%(refname:short)"])).trim().split("\n");

describe("deleting a task", () => {
  it("removes its worktree and its unmerged branch", async () => {
    await implemented("task-13", "Throw away");
    const { worktree, branch } = state(tasks).tasks["task-13"]!;
    await commitIn(worktree!, "draft.md", "feat: draft");
    writeFileSync(join(worktree!, "scratch.md"), "scratch\n");

    await dispatch(DeleteTask, { taskId: "task-13" });

    expect(state(tasks).tasks["task-13"]).toBeUndefined();
    expect(existsSync(worktree!)).toBe(false);
    expect(await branches()).not.toContain(branch);
    expect(await git(workshop.target, ["worktree", "list"])).not.toContain(worktree);
  });

  it("keeps a merged task's commits on the trunk", async () => {
    await implemented("task-14", "Keep me");
    await landed("task-14", "kept.md", "feat: keep me");
    const { branch, merge } = state(tasks).tasks["task-14"]!;

    await dispatch(DeleteTask, { taskId: "task-14" });

    expect(await branches()).not.toContain(branch);
    expect(await revParse(workshop.target, "main")).toBe(merge?.sha);
  });

  it("deletes a task that was never started", async () => {
    await dispatch(CreateTask, { taskId: "task-15" });
    await dispatch(DeleteTask, { taskId: "task-15" });
    expect(state(tasks).tasks["task-15"]).toBeUndefined();
  });

  it("deletes a task whose worktree is already gone", async () => {
    await implemented("task-16", "Gone");
    const { worktree, branch } = state(tasks).tasks["task-16"]!;
    await git(workshop.target, ["worktree", "remove", "--force", worktree!]);
    await dispatch(DeleteTask, { taskId: "task-16" });
    expect(await branches()).not.toContain(branch);
  });

  it("stops claude while it is still working", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateTask, { taskId: "task-17" });
    await dispatch(ImplementTask, { taskId: "task-17", prompt: "Busy" });
    await vi.waitFor(() => expect(state(tasks).tasks["task-17"]?.runId).toBeDefined());
    const { worktree } = state(tasks).tasks["task-17"]!;

    await dispatch(DeleteTask, { taskId: "task-17" });

    expect(state(tasks).tasks["task-17"]).toBeUndefined();
    expect(existsSync(worktree!)).toBe(false);
  });

  it("stops claude and the preview together", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateTask, { taskId: "task-18" });
    await dispatch(ImplementTask, { taskId: "task-18", prompt: "Preview then delete" });
    await dispatch(PreviewTask, { taskId: "task-18" });
    await vi.waitFor(() => {
      const task = state(tasks).tasks["task-18"]!;
      expect(task.runId).toBeDefined();
      expect(task.preview?.runId).toBeDefined();
    });

    await dispatch(DeleteTask, { taskId: "task-18" });

    expect(state(tasks).tasks["task-18"]).toBeUndefined();
  });

  it("stops a running commit", async () => {
    await implemented("task-19", "Delete while committing");
    writeFileSync(join(state(tasks).tasks["task-19"]!.worktree!, "busy.md"), "busy\n");
    steps(() => new Promise(() => {}));
    await dispatch(CommitTask, { taskId: "task-19" });
    await vi.waitFor(() => expect(state(tasks).tasks["task-19"]!.commit?.runId).toBeDefined());

    await dispatch(DeleteTask, { taskId: "task-19" });

    expect(state(tasks).tasks["task-19"]).toBeUndefined();
  });
});

describe("the repository", () => {
  it("lists the trunk's commits", async () => {
    const repository = await dispatch(ReadRepository, {});
    expect(basename(repository.path)).toBe("app");
    expect(repository.mainBranch).toBe("main");
    expect(repository.preview).toBe("pnpm install && pnpm start");
    expect(repository.commits.at(-1)?.subject).toBe("Start");
  });

  it("lists the worktrees that are still on disk", async () => {
    await implemented("task-28", "Here");
    await implemented("task-29", "Gone");
    const here = state(tasks).tasks["task-28"]!.worktree!;
    const gone = state(tasks).tasks["task-29"]!.worktree!;
    rmSync(gone, { recursive: true, force: true });

    const repository = await dispatch(ReadRepository, {});

    expect(repository.worktrees).toContain(here);
    expect(repository.worktrees).not.toContain(gone);
    await expectRejected(PreviewTask, { taskId: "task-29" }, /is gone/);
  });
});
