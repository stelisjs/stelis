import { existsSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  dispatch,
  expectProjection,
  expectRejected,
  state,
  steps,
  type TestStep,
} from "stelisjs/testing";
import {
  CommitTask,
  CreateTask,
  DeleteTask,
  EndTurn,
  ImplementTask,
  PreviewTask,
  ReadRepository,
  ReopenImplementation,
  WriteTask,
} from "../commands/commands.ts";
import { tasks } from "../events/projection.ts";
import { git, isClean, revParse } from "../git/git.ts";
import { workshop } from "../config.ts";
import { previewCommand } from "../workflows/preview.ts";
import { claude, commitPrompt } from "../workshop.ts";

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

const settledCommit = (taskId: string) =>
  vi.waitFor(
    () => {
      const { status } = state(tasks).tasks[taskId]!;
      expect(status).not.toMatch(/^(committing|merging)$/);
    },
    { timeout: 10_000 },
  );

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

  it("finishes when claude ends its turn", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateTask, { taskId: "task-18" });
    await dispatch(ImplementTask, { taskId: "task-18", prompt: "Stay open" });
    const sessionId = await vi.waitFor(() => state(tasks).tasks["task-18"]!.sessionId!);

    await dispatch(EndTurn, { session_id: sessionId });

    await vi.waitFor(() =>
      expectProjection(tasks, {
        tasks: { "task-18": { status: "implemented", finished: true } },
      }),
    );
  });

  it("ends only a running claude's turn", async () => {
    await expectRejected(EndTurn, { session_id: "session-404" }, /No task is running/);
  });

  it("records a failed run's exit code", async () => {
    steps(() => {
      throw new Error("exit 1");
    });
    await dispatch(CreateTask, { taskId: "task-3" });
    await dispatch(ImplementTask, { taskId: "task-3", prompt: "Fail" });
    expectProjection(tasks, {
      tasks: { "task-3": { status: "implemented", finished: false, reason: "exit 1" } },
    });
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
        "task-21": { status: "implemented", preview: { runId: step?.runId, finished: true } },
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
        "task-22": { status: "implemented", preview: { finished: false, reason: "exit 130" } },
      },
    });
  });

  it("previews only an implemented task", async () => {
    await dispatch(CreateTask, { taskId: "task-23" });
    await expectRejected(PreviewTask, { taskId: "task-23" }, /not implemented/);
  });

  it("holds the task while the preview runs", async () => {
    await implemented("task-24", "Busy preview");
    let stop = () => {};
    steps(() => new Promise((resolve) => (stop = () => resolve({ exitCode: 0 }))));
    await dispatch(PreviewTask, { taskId: "task-24" });
    await vi.waitFor(() =>
      expectProjection(tasks, { tasks: { "task-24": { status: "previewing" } } }),
    );
    await expectRejected(CommitTask, { taskId: "task-24" }, /not implemented/);
    stop();
  });

  it("forgets the preview when claude is reopened", async () => {
    await implemented("task-25", "Reopen after preview");
    steps(() => ({ exitCode: 0 }));
    await dispatch(PreviewTask, { taskId: "task-25" });
    await dispatch(ReopenImplementation, { taskId: "task-25", newSession: false });
    expectProjection(tasks, {
      tasks: { "task-25": { status: "implemented", preview: undefined } },
    });
  });
});

describe("committing a task", () => {
  it("has claude commit the worktree, then merges the branch into main", async () => {
    await implemented("task-7", "Add a page");
    const ran: TestStep[] = [];
    steps(async (step) => {
      ran.push(step);
      await commitIn(step.cwd!, "page.md", "feat: add a page");
      return { exitCode: 0 };
    });
    await dispatch(CommitTask, { taskId: "task-7" });
    await settledCommit("task-7");

    const [step] = ran;
    expect(step?.command).toBe(
      claude(workshop.url, "--session-id", step?.runId ?? "", commitPrompt("Add a page", "main")),
    );
    expect(step?.cwd).toBe(`${workshop.worktreeRoot}/task-7-add-a-page`);
    const sha = await revParse(workshop.target, "main");
    expectProjection(tasks, {
      tasks: {
        "task-7": {
          status: "merged",
          commit: { runId: step?.runId, finished: true, sha, merged: sha },
        },
      },
    });
    const repository = await dispatch(ReadRepository, {});
    expect(repository.commits.map((commit) => commit.subject)).toContain("feat: add a page");
  });

  it("merges by a merge commit when main moved on", async () => {
    await implemented("task-8", "Add a footer");
    await commitIn(workshop.target, "header.md", "feat: add a header");
    steps(async (step) => {
      await commitIn(step.cwd!, "footer.md", "feat: add a footer");
      return { exitCode: 0 };
    });
    await dispatch(CommitTask, { taskId: "task-8" });
    await settledCommit("task-8");

    const merged = await revParse(workshop.target, "main");
    const sha = await revParse(workshop.target, "task/task-8-add-a-footer");
    expect(sha).not.toBe(merged);
    expectProjection(tasks, {
      tasks: { "task-8": { status: "merged", commit: { sha, merged } } },
    });
    const log = (await git(workshop.target, ["log", "-3", "--format=%s"])).trim().split("\n");
    expect(log[0]).toMatch(/^Merge branch 'task\/task-8-add-a-footer'/);
    expect(log.slice(1)).toEqual(
      expect.arrayContaining(["feat: add a footer", "feat: add a header"]),
    );
  });

  it("merges once claude ends its commit turn", async () => {
    await implemented("task-19", "Add a sidebar");
    steps(() => new Promise(() => {}));
    await dispatch(CommitTask, { taskId: "task-19" });
    const sessionId = await vi.waitFor(() => state(tasks).tasks["task-19"]!.commit!.sessionId!);
    await commitIn(state(tasks).tasks["task-19"]!.worktree!, "sidebar.md", "feat: add a sidebar");

    await dispatch(EndTurn, { session_id: sessionId });
    await settledCommit("task-19");

    expectProjection(tasks, {
      tasks: { "task-19": { status: "merged", commit: { finished: true } } },
    });
  });

  it("keeps the commit when the merge fails", async () => {
    await implemented("task-20", "Conflict");
    await commitIn(workshop.target, "conflict.md", "feat: trunk version");
    let sha = "";
    steps(async (step) => {
      await commitIn(step.cwd!, "conflict.md", "feat: task version");
      sha = await revParse(step.cwd!, "HEAD");
      return { exitCode: 0 };
    });
    await dispatch(CommitTask, { taskId: "task-20" });
    await settledCommit("task-20");

    expectProjection(tasks, {
      tasks: {
        "task-20": {
          status: "implemented",
          commit: { sha, merged: undefined, reason: expect.stringMatching(/merge/) },
        },
      },
    });
    expect(await isClean(workshop.target)).toBe(true);
  });

  it("stays implemented when nothing was committed", async () => {
    await implemented("task-9", "Nothing");
    steps(() => ({ exitCode: 0 }));
    await dispatch(CommitTask, { taskId: "task-9" });
    await settledCommit("task-9");
    expectProjection(tasks, {
      tasks: {
        "task-9": {
          status: "implemented",
          commit: { finished: true, reason: expect.stringMatching(/Nothing was committed/) },
        },
      },
    });
  });

  it("stays implemented when the worktree is left dirty", async () => {
    await implemented("task-10", "Dirty");
    steps((step) => {
      writeFileSync(join(step.cwd!, "dirty.md"), "dirty\n");
      return { exitCode: 0 };
    });
    await dispatch(CommitTask, { taskId: "task-10" });
    await settledCommit("task-10");
    expectProjection(tasks, {
      tasks: {
        "task-10": {
          status: "implemented",
          commit: { reason: expect.stringMatching(/uncommitted/) },
        },
      },
    });
  });

  it("stays implemented when claude exits before it finishes", async () => {
    await implemented("task-11", "Quit");
    steps(() => {
      throw new Error("exit 1");
    });
    await dispatch(CommitTask, { taskId: "task-11" });
    await settledCommit("task-11");
    expectProjection(tasks, {
      tasks: {
        "task-11": { status: "implemented", commit: { finished: false, reason: "exit 1" } },
      },
    });
  });

  it("commits only an implemented task", async () => {
    await dispatch(CreateTask, { taskId: "task-12" });
    await expectRejected(CommitTask, { taskId: "task-12" }, /not implemented/);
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
    steps(async (step) => {
      await commitIn(step.cwd!, "kept.md", "feat: keep me");
      return { exitCode: 0 };
    });
    await dispatch(CommitTask, { taskId: "task-14" });
    await settledCommit("task-14");
    const { branch, commit } = state(tasks).tasks["task-14"]!;

    await dispatch(DeleteTask, { taskId: "task-14" });

    expect(await branches()).not.toContain(branch);
    expect(await revParse(workshop.target, "main")).toBe(commit?.merged);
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

  it("stops a running preview", async () => {
    await implemented("task-18", "Preview then delete");
    steps(() => new Promise(() => {}));
    await dispatch(PreviewTask, { taskId: "task-18" });
    await vi.waitFor(() => expect(state(tasks).tasks["task-18"]?.preview?.runId).toBeDefined());

    await dispatch(DeleteTask, { taskId: "task-18" });

    expect(state(tasks).tasks["task-18"]).toBeUndefined();
  });

  it("waits for a merge to finish", async () => {
    await implemented("task-19", "Merging");
    let exit = () => {};
    steps(() => new Promise((resolve) => (exit = () => resolve({ exitCode: 0 }))));
    await dispatch(CommitTask, { taskId: "task-19" });
    await vi.waitFor(() => expect(state(tasks).tasks["task-19"]?.commit?.runId).toBeDefined());
    exit();
    await settledCommit("task-19");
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
});
