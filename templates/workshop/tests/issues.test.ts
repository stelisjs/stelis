import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { promisify } from "node:util";
import { describe, expect, it, vi } from "vitest";
import {
  app,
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
  CommitIssue,
  CreateIssue,
  DeleteIssue,
  EndTurn,
  ImplementIssue,
  MergeIssue,
  PreviewIssue,
  ReadRepository,
  RebaseIssue,
  ReopenImplementation,
  ReopenWithPrompt,
  ResolveConflict,
  WriteIssue,
} from "../commands/commands.ts";
import { RunFailed } from "stelisjs/events";
import { openClaude, issues } from "../events/projection.ts";
import { git, isClean, rebaseInProgress, revParse } from "../git/git.ts";
import { workshop } from "../config.ts";
import { mergeCommand } from "../workflows/merge.ts";
import { previewCommand } from "../workflows/preview.ts";
import { rebaseCommand } from "../workflows/rebase.ts";
import { claude, commitPrompt, rejectedCommitPrompt, resolvePrompt, slugOf } from "../workshop.ts";

const shell = promisify(execFile);

const WAIT = { timeout: 10_000 };

async function run(step: TestStep) {
  try {
    await shell("/bin/sh", ["-c", step.command], { cwd: step.cwd });
    return { exitCode: 0 };
  } catch {
    throw new Error("exit 1");
  }
}

async function merge(issueNum: number) {
  steps((step) => (step.workflow === "merge" ? run(step) : { exitCode: 0 }));
  await dispatch(MergeIssue, { issueNum });
  return vi.waitFor(() => {
    const issue = state(issues).issues[issueNum]!;
    expect(issue.status).not.toBe("merging");
    expect(issue.merge?.sha ?? issue.merge?.reason).toBeDefined();
    return issue;
  }, WAIT);
}

async function commitIn(cwd: string, file: string, subject: string) {
  writeFileSync(join(cwd, file), `${subject}\n`);
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "--quiet", "-m", subject]);
}

async function implemented(title: string) {
  steps(() => ({ exitCode: 0 }));
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(ImplementIssue, { issueNum, title });
  return issueNum;
}

async function landed(issueNum: number, file: string, subject: string) {
  await commitIn(state(issues).issues[issueNum]!.worktree!, file, subject);
  return merge(issueNum);
}

describe("an issue", () => {
  it("is numbered from 1 and never takes a deleted issue's number", async () => {
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 1 });
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 2 });
    await dispatch(DeleteIssue, { issueNum: 2 });
    expect(await dispatch(CreateIssue, {})).toEqual({ issueNum: 3 });
    expectProjection(issues, { issues: { 1: { status: "new" }, 3: { status: "new" } }, last: 3 });
    expect(state(issues).issues[2]).toBeUndefined();
  });

  it("keeps what is written before it is implemented", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a log", prompt: "" });
    await dispatch(WriteIssue, { issueNum: 1, title: "Add a login page", prompt: "With email." });
    expectProjection(issues, {
      issues: { 1: { status: "new", title: "Add a login page", prompt: "With email." } },
    });
  });

  it("is written only until it is implemented", async () => {
    await implemented("Done");
    await expectRejected(WriteIssue, { issueNum: 1, title: "Done", prompt: "More" }, /already/);
    expectProjection(issues, { issues: { 1: { title: "Done", prompt: "" } } });
  });

  it("implements its prompt with claude in its own worktree", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, {
      issueNum: 1,
      title: "Add a login page",
      prompt: "With email.",
    });

    expectProjection(issues, {
      issues: {
        1: {
          status: "implemented",
          title: "Add a login page",
          branch: "issue/1-add-a-login-page",
          finished: true,
        },
      },
    });
    const [step] = ran;
    expect(step?.command).toBe(
      claude(workshop.url, "--session-id", step?.runId ?? "", "# Add a login page\n\nWith email."),
    );
    expect(step?.cwd).toBe(`${workshop.worktreeRoot}/1-add-a-login-page`);
    expect(existsSync(step!.cwd!)).toBe(true);
    expect((await git(step!.cwd!, ["symbolic-ref", "--short", "HEAD"])).trim()).toBe(
      "issue/1-add-a-login-page",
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
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Choose", claude: options });
    await dispatch(ReopenImplementation, { issueNum: 1, newSession: false });

    const [first, second] = ran;
    const sessionId = first?.runId ?? "";
    expect(first?.command).toBe(
      claude(workshop.url, ...flags, "--session-id", sessionId, "Choose"),
    );
    expect(second?.command).toBe(claude(workshop.url, ...flags, "--resume", sessionId));
    expectProjection(issues, { issues: { 1: { claude: options } } });
  });

  it("is implemented once", async () => {
    steps(() => ({}));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Once" });
    await expectRejected(ImplementIssue, { issueNum: 1, title: "Twice" }, /already/);
  });

  it("is implemented only with a title", async () => {
    await dispatch(CreateIssue, {});
    await expect(
      dispatch(ImplementIssue, { issueNum: 1, title: " ", prompt: "Untitled" }),
    ).rejects.toThrow(/title/);
    expectProjection(issues, { issues: { 1: { status: "new" } } });
  });

  it("reopens claude in the same session once it exited", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 143 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Reopen me" });
    await dispatch(ReopenImplementation, { issueNum: 1, newSession: false });

    const [first, second] = ran;
    expect(second?.command).toBe(claude(workshop.url, "--resume", first?.runId ?? ""));
    expect(second?.cwd).toBe(first?.cwd);
    expectProjection(issues, {
      issues: { 1: { status: "implemented", runId: second?.runId, sessionId: first?.runId } },
    });
  });

  it("starts a new claude session with the prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 1 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Again" });
    await dispatch(ReopenImplementation, { issueNum: 1, newSession: true });

    const [, second] = ran;
    expect(second?.command).toBe(
      claude(workshop.url, "--session-id", second?.runId ?? "", "Again"),
    );
    expectProjection(issues, { issues: { 1: { sessionId: second?.runId } } });
  });

  it("reopens only a finished issue", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(
      ReopenImplementation,
      { issueNum: 1, newSession: false },
      /not implemented/,
    );
  });

  it("stops a running claude and resumes its session with a new prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Start" });
    const sessionId = await vi.waitFor(() => state(issues).issues[1]!.sessionId!);

    await dispatch(ReopenWithPrompt, { issueNum: 1, stage: "implementer", prompt: "Go on" });

    await vi.waitFor(() => expect(ran).toHaveLength(2));
    const [first, second] = ran;
    expectEvent(RunFailed, { runId: first?.runId });
    expect(second?.command).toBe(claude(workshop.url, "--resume", sessionId, "Go on"));
    expect(second?.cwd).toBe(first?.cwd);
    expectProjection(issues, {
      issues: {
        1: { status: "implementing", runId: second?.runId, sessionId, exit: undefined },
      },
    });
  });

  it("resumes an exited claude with a new prompt", async () => {
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 143 };
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Start" });
    await dispatch(ReopenImplementation, { issueNum: 1, newSession: false });
    const [first, second] = ran;
    expect(second?.runId).not.toBe(first?.runId);

    await dispatch(ReopenWithPrompt, { issueNum: 1, stage: "implementer", prompt: "Go on" });

    const [, , third] = ran;
    expect(third?.command).toBe(claude(workshop.url, "--resume", first?.runId ?? "", "Go on"));
    expectProjection(issues, {
      issues: { 1: { status: "implemented", runId: third?.runId, sessionId: first?.runId } },
    });
  });

  it("reopens the implementer with a prompt only once it has started", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(
      ReopenWithPrompt,
      { issueNum: 1, stage: "implementer", prompt: "Go on" },
      /not being implemented/,
    );
  });

  it("is implemented when claude ends its turn, and keeps claude open", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Stay open" });
    const sessionId = await vi.waitFor(() => state(issues).issues[1]!.sessionId!);

    await dispatch(EndTurn, { session_id: sessionId });

    await vi.waitFor(() =>
      expectProjection(issues, {
        issues: { 1: { status: "implemented", finished: true, exit: undefined } },
      }),
    );
    const issue = state(issues).issues[1]!;
    expect(openClaude(issue)).toBe(issue.runId);
    await expectRejected(ReopenImplementation, { issueNum: 1, newSession: false }, /still open/);

    await dispatch(EndTurn, { session_id: sessionId });
    expectProjection(issues, { issues: { 1: { status: "implemented", exit: undefined } } });
  });

  it("stops claude once the issue is merged", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Land me" });
    const sessionId = await vi.waitFor(() => state(issues).issues[1]!.sessionId!);
    await commitIn(state(issues).issues[1]!.worktree!, "landed.md", "feat: land");
    await dispatch(EndTurn, { session_id: sessionId });

    await merge(1);

    await vi.waitFor(() =>
      expectProjection(issues, {
        issues: {
          1: {
            status: "merged",
            finished: true,
            exit: { finished: false, reason: "The issue is merged." },
          },
        },
      }),
    );
    expect(openClaude(state(issues).issues[1]!)).toBeUndefined();
  });

  it("records a failed run's exit code", async () => {
    steps(() => {
      throw new Error("exit 1");
    });
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Fail" });
    expectProjection(issues, {
      issues: { 1: { status: "implemented", finished: false, exit: { reason: "exit 1" } } },
    });
  });
});

describe("a sub-issue", () => {
  it("branches off its parent's branch and merges into it", async () => {
    await implemented("Parent");
    const parent = state(issues).issues[1]!;
    await commitIn(parent.worktree!, "parent.md", "feat: parent work");
    const tip = await revParse(parent.worktree!, "HEAD");

    await dispatch(CreateIssue, { parent: 1 });
    await dispatch(ImplementIssue, { issueNum: 2, title: "Child" });
    const child = state(issues).issues[2]!;
    expect(child.base).toBe(tip);
    expect(await revParse(child.worktree!, "HEAD")).toBe(tip);

    await landed(2, "child.md", "feat: child work");

    const merged = await revParse(parent.worktree!, "HEAD");
    expect(merged).not.toBe(tip);
    expectProjection(issues, {
      issues: { 2: { status: "merged", parent: 1, merge: { sha: merged } } },
    });
    expect(await git(parent.worktree!, ["log", "-1", "--format=%s"])).toContain("child work");
    expect(await git(workshop.target, ["log", "--format=%s", "main"])).not.toContain("child");
  });

  it("branches off a chosen trunk commit", async () => {
    const start = (await dispatch(ReadRepository, {})).commits.at(-1)!.sha;
    await commitIn(workshop.target, "later.md", "feat: later");
    await dispatch(CreateIssue, { base: start });
    expectProjection(issues, { issues: { 1: { status: "new", base: start } } });

    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementIssue, { issueNum: 1, title: "From the start" });
    const issue = state(issues).issues[1]!;
    expect(issue.base).toBe(start);
    expect(await revParse(issue.worktree!, "HEAD")).toBe(start);
  });

  it("merges into the trunk once its parent is merged", async () => {
    await implemented("Parent lands");
    await dispatch(CreateIssue, { parent: 1 });
    await landed(1, "landed.md", "feat: parent landed");

    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementIssue, { issueNum: 2, title: "Child after" });
    await landed(2, "after.md", "feat: child after");

    const merged = await revParse(workshop.target, "main");
    expectProjection(issues, {
      issues: { 2: { status: "merged", merge: { sha: merged } } },
    });
    expect(await git(workshop.target, ["log", "-1", "--format=%s", "main"])).toContain(
      "child after",
    );
  });

  it("needs a parent with a branch that is not merged yet", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(CreateIssue, { parent: 1 }, /no branch/);
    await implemented("Merged parent");
    await landed(2, "done.md", "feat: done");
    await expectRejected(CreateIssue, { parent: 2 }, /merged/);
  });

  it("keeps its parent from being deleted", async () => {
    await implemented("Keep parent");
    await dispatch(CreateIssue, { parent: 1 });
    await expectRejected(DeleteIssue, { issueNum: 1 }, /sub-issues/);
    await dispatch(DeleteIssue, { issueNum: 2 });
    await dispatch(DeleteIssue, { issueNum: 1 });
    expect(state(issues).issues[1]).toBeUndefined();
  });
});

describe("previewing an issue", () => {
  it("runs the start command in the worktree", async () => {
    await implemented("Preview me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return { exitCode: 0 };
    });
    await dispatch(PreviewIssue, { issueNum: 1 });

    const [step] = ran;
    expect(step?.command).toBe(previewCommand(workshop));
    expect(step?.command).toMatch(/scripts\/preview\.ts .*\/preview 'pnpm install && pnpm start'$/);
    expect(step?.cwd).toBe(state(issues).issues[1]!.worktree);
    expectProjection(issues, {
      issues: {
        1: {
          status: "implemented",
          preview: { runId: step?.runId, running: false, finished: true },
        },
      },
    });
  });

  it("records how the preview stopped", async () => {
    await implemented("Stop me");
    steps(() => {
      throw new Error("exit 130");
    });
    await dispatch(PreviewIssue, { issueNum: 1 });
    expectProjection(issues, {
      issues: {
        1: { preview: { running: false, finished: false, reason: "exit 130" } },
      },
    });
  });

  it("previews only an issue with a worktree", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(PreviewIssue, { issueNum: 1 }, /no worktree/);
  });

  it("previews while claude is still implementing", async () => {
    steps((step) => (step.workflow === "implement" ? new Promise(() => {}) : { exitCode: 0 }));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Preview early" });
    await dispatch(PreviewIssue, { issueNum: 1 });
    expectProjection(issues, {
      issues: { 1: { status: "implementing", preview: { running: false, finished: true } } },
    });
  });

  it("merges while the preview runs", async () => {
    await implemented("Busy preview");
    let stop = () => {};
    steps((step) =>
      step.workflow === "preview"
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : new Promise(() => {}),
    );
    await dispatch(PreviewIssue, { issueNum: 1 });
    await vi.waitFor(() => expect(state(issues).issues[1]?.preview?.runId).toBeDefined());
    await landed(1, "busy.md", "feat: busy");
    expectProjection(issues, {
      issues: { 1: { status: "merged", preview: { running: true } } },
    });
    stop();
  });

  it("keeps the preview running while claude is reopened", async () => {
    await implemented("Reopen under preview");
    let stop = () => {};
    steps((step) =>
      step.workflow === "preview"
        ? new Promise((resolve) => (stop = () => resolve({ exitCode: 0 })))
        : { exitCode: 0 },
    );
    await dispatch(PreviewIssue, { issueNum: 1 });
    const runId = await vi.waitFor(() => state(issues).issues[1]!.preview!.runId!);
    await dispatch(ReopenImplementation, { issueNum: 1, newSession: false });
    expectProjection(issues, {
      issues: { 1: { status: "implemented", preview: { runId, running: true } } },
    });
    stop();
  });

  it("restarts the preview in place of the one still running", async () => {
    await implemented("Restart me");
    let stopFirst = () => {};
    steps(() => new Promise((_, reject) => (stopFirst = () => reject(new Error("exit 143")))));
    await dispatch(PreviewIssue, { issueNum: 1 });
    const first = await vi.waitFor(() => state(issues).issues[1]!.preview!.runId!);
    steps(() => ({ exitCode: 0 }));
    await dispatch(PreviewIssue, { issueNum: 1 });
    const second = state(issues).issues[1]!.preview!.runId;
    expect(second).not.toBe(first);
    stopFirst();
    await vi.waitFor(() => expectEvent(RunFailed, { runId: first }));
    expectProjection(issues, {
      issues: { 1: { preview: { runId: second, running: false, finished: true } } },
    });
  });
});

function rebaseSteps(
  resolver: (step: TestStep) => Promise<Record<string, unknown>> = () => new Promise(() => {}),
): TestStep[] {
  const ran: TestStep[] = [];
  steps(async (step) => {
    ran.push(step);
    return step.workflow === "rebase" ? run(step) : resolver(step);
  });
  return ran;
}

const rebased = (issueNum: number) =>
  vi.waitFor(() => {
    const issue = state(issues).issues[issueNum]!;
    expect(issue.status).toBe("implemented");
    expect(issue.rebase?.sha ?? issue.rebase?.reason).toBeDefined();
    return issue;
  }, WAIT);

async function conflicted(title: string) {
  const issueNum = await implemented(title);
  const { worktree = "" } = state(issues).issues[issueNum]!;
  const file = `${slugOf(issueNum, title)}.md`;
  await commitIn(worktree, file, `feat: #${issueNum} on the branch`);
  await commitIn(workshop.target, file, `feat: #${issueNum} on main`);
  const tip = await revParse(worktree, "HEAD");
  const ran = rebaseSteps();
  await dispatch(RebaseIssue, { issueNum });
  const sessionId = await vi.waitFor(() => {
    const issue = state(issues).issues[issueNum]!;
    expect(issue.rebase?.resolver?.sessionId).toBeDefined();
    return issue.rebase!.resolver!.sessionId!;
  }, WAIT);
  return { ran, worktree, file, tip, sessionId };
}

describe("rebasing an issue", () => {
  it("fetches and rebases the branch onto main", async () => {
    await implemented("Rebase onto trunk");
    const { worktree = "" } = state(issues).issues[1]!;
    await commitIn(worktree, "rebase-branch.md", "feat: rebase branch");
    await commitIn(workshop.target, "rebase-main.md", "feat: rebase main");
    const ran = rebaseSteps();

    await dispatch(RebaseIssue, { issueNum: 1 });
    const issue = await rebased(1);

    const main = await revParse(workshop.target, "main");
    const head = await revParse(worktree, "HEAD");
    expect(ran[0]?.command).toBe(rebaseCommand(workshop, "main"));
    expect(ran[0]?.cwd).toBe(worktree);
    expect(await revParse(worktree, "HEAD~1")).toBe(main);
    expect(issue.base).toBe(main);
    expectProjection(issues, {
      issues: { 1: { rebase: { onto: "main", sha: head, exit: { finished: true } } } },
    });
    expect(ran).toHaveLength(1);
  });

  it("rebases a sub-issue onto its parent's branch", async () => {
    await implemented("Rebase parent");
    await dispatch(CreateIssue, { parent: 1 });
    steps(() => ({ exitCode: 0 }));
    await dispatch(ImplementIssue, { issueNum: 2, title: "Rebase child" });
    const parent = state(issues).issues[1]!;
    await commitIn(parent.worktree!, "rebase-parent.md", "feat: parent moved on");
    rebaseSteps();

    await dispatch(RebaseIssue, { issueNum: 2 });
    const child = await rebased(2);

    expect(child.rebase?.onto).toBe(parent.branch);
    expect(await revParse(child.worktree!, "HEAD")).toBe(await revParse(parent.worktree!, "HEAD"));
  });

  it("hands conflicts to claude and finishes when its turn ends without a rebase in progress", async () => {
    const { ran, worktree, file, sessionId } = await conflicted("Clash");
    const resolver = ran[1]!;
    expect(resolver.workflow).toBe("resolve");
    expect(resolver.cwd).toBe(worktree);
    expect(resolver.command).toBe(
      claude(workshop.url, "--session-id", resolver.runId, resolvePrompt("Clash", "main")),
    );
    expectProjection(issues, {
      issues: { 1: { status: "resolving", rebase: { exit: { finished: false } } } },
    });
    await expectRejected(CommitIssue, { issueNum: 1 }, /not implemented/);

    await dispatch(EndTurn, { session_id: sessionId });
    expect(await rebaseInProgress(worktree)).toBe(true);
    expectProjection(issues, { issues: { 1: { status: "resolving" } } });

    writeFileSync(join(worktree, file), "both\n");
    await git(worktree, ["add", file]);
    await git(worktree, ["-c", "core.editor=true", "rebase", "--continue"]);
    await dispatch(EndTurn, { session_id: sessionId });
    const issue = await rebased(1);

    expect(await revParse(worktree, "HEAD~1")).toBe(await revParse(workshop.target, "main"));
    expect(issue.rebase?.sha).toBe(await revParse(worktree, "HEAD"));
    expect(issue.rebase?.resolver?.exit).toMatchObject({ reason: "The rebase is over." });
  });

  it("aborts a rebase stopped on conflicts", async () => {
    const { worktree, tip } = await conflicted("Abort clash");

    await dispatch(AbortRebase, { issueNum: 1 });

    expectProjection(issues, {
      issues: {
        1: {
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
    await implemented("Resolve twice");
    const { worktree = "" } = state(issues).issues[1]!;
    await commitIn(worktree, "changed.md", "feat: twice on the branch");
    await commitIn(workshop.target, "changed.md", "feat: twice on main");
    const ran = rebaseSteps(() => exits.shift()!() as Promise<Record<string, unknown>>);
    await dispatch(RebaseIssue, { issueNum: 1 });
    await vi.waitFor(
      () =>
        expectProjection(issues, {
          issues: {
            1: {
              status: "resolving",
              rebase: { resolver: { exit: { reason: "exit 1" } } },
            },
          },
        }),
      WAIT,
    );

    await dispatch(ResolveConflict, { issueNum: 1 });

    await vi.waitFor(() => expect(ran).toHaveLength(3));
    expectProjection(issues, {
      issues: { 1: { rebase: { resolver: { runId: ran[2]!.runId, exit: undefined } } } },
    });
    await expectRejected(ResolveConflict, { issueNum: 1 }, /still open/);
  });

  it("rebases only an implemented issue", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(RebaseIssue, { issueNum: 1 }, /not implemented/);
    await expectRejected(AbortRebase, { issueNum: 1 }, /no rebase stopped/);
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

async function implementing(title: string) {
  steps(() => new Promise(() => {}));
  const { issueNum } = await dispatch(CreateIssue, {});
  await dispatch(ImplementIssue, { issueNum, title });
  return vi.waitFor(() => {
    const issue = state(issues).issues[issueNum]!;
    expect(issue.sessionId).toBeDefined();
    return { worktree: issue.worktree!, sessionId: issue.sessionId!, base: issue.base! };
  });
}

async function changed(title: string) {
  const started = await implementing(title);
  writeFileSync(join(started.worktree, "changed.md"), `${title}\n`);
  await dispatch(EndTurn, { session_id: started.sessionId });
  await vi.waitFor(() => expect(state(issues).issues[1]!.status).toBe("implemented"), WAIT);
  return started;
}

const commitSession = (issueNum: number) =>
  vi.waitFor(() => {
    const { commit } = state(issues).issues[issueNum]!;
    expect(openClaude(commit)).toBeDefined();
    return commit!.sessionId!;
  }, WAIT);

const commitOf = (issueNum: number) =>
  vi.waitFor(() => {
    const issue = state(issues).issues[issueNum]!;
    expect(issue.status).toBe("implemented");
    expect(issue.commit?.sha).toBeDefined();
    return issue.commit!;
  }, WAIT);

const staged = async (worktree: string) =>
  (await git(worktree, ["diff", "--cached", "--name-only"])).trim().split("\n");

describe("committing an issue", () => {
  it("leaves claude's work uncommitted when its turn ends", async () => {
    const { worktree, base } = await changed("Add a menu");
    await app().settled();

    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await isClean(worktree)).toBe(false);
    expectProjection(issues, { issues: { 1: { status: "implemented", commit: undefined } } });
    expect(openClaude(state(issues).issues[1])).toBeDefined();
  });

  it("stages the worktree's changes and has claude commit them", async () => {
    const { worktree, base } = await changed("Add a footer bar");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });

    await dispatch(CommitIssue, { issueNum: 1 });
    const session = await commitSession(1);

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
    expect(await staged(worktree)).toEqual(["changed.md"]);
    expectProjection(issues, { issues: { 1: { status: "committing" } } });

    await git(worktree, ["commit", "--quiet", "-m", "feat: add a footer bar"]);
    await dispatch(EndTurn, { session_id: session });
    const commit = await commitOf(1);

    expect(commit).toMatchObject({
      runId: step?.runId,
      sha: await revParse(worktree, "HEAD"),
      exit: { reason: "The work is committed." },
    });
    expect(await revParse(worktree, "HEAD~1")).toBe(base);
  });

  it("reopens the implementer with what the commit's claude reported, and commits again after its turn", async () => {
    const { worktree, sessionId, base } = await changed("Lint me");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return new Promise(() => {});
    });
    await dispatch(CommitIssue, { issueNum: 1 });
    const first = await commitSession(1);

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
    expectProjection(issues, {
      issues: {
        1: {
          status: "implementing",
          runId: reopened?.runId,
          sessionId,
          commit: { rejected: "pre-commit: lint failed", exit: { reason: "The commit failed." } },
        },
      },
    });

    writeFileSync(join(worktree, "changed.md"), "Linted\n");
    await dispatch(EndTurn, { session_id: sessionId });
    const second = await commitSession(1);

    expect(second).not.toBe(first);
    expect(await revParse(worktree, "HEAD")).toBe(base);
    expect(await staged(worktree)).toEqual(["changed.md"]);
    await git(worktree, ["commit", "--quiet", "-m", "feat: lint me"]);
    await dispatch(EndTurn, { session_id: second });
    const commit = await commitOf(1);

    expect(commit.rejected).toBeUndefined();
    expect(await revParse(worktree, "HEAD")).toBe(commit.sha);
  });

  it("commits only an implemented issue with something to commit", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(CommitIssue, { issueNum: 1 }, /not implemented/);
    await implemented("Nothing to commit");
    await expectRejected(CommitIssue, { issueNum: 2 }, /nothing to commit/);
  });
});

describe("merging an issue", () => {
  it("merges the committed branch into main in a terminal", async () => {
    await implemented("Add a page");
    const { worktree = "", branch = "" } = state(issues).issues[1]!;
    await commitIn(worktree, "page.md", "feat: add a page");
    const head = await revParse(worktree, "HEAD");
    const ran: TestStep[] = [];
    steps((step) => {
      ran.push(step);
      return run(step);
    });

    await dispatch(MergeIssue, { issueNum: 1 });

    await vi.waitFor(() => expect(state(issues).issues[1]!.status).toBe("merged"), WAIT);
    expect(ran.map(({ command, cwd }) => ({ command, cwd }))).toEqual([
      { command: mergeCommand(workshop, branch), cwd: workshop.target },
    ]);
    expect(await revParse(workshop.target, "main")).toBe(head);
    expectProjection(issues, {
      issues: {
        1: {
          status: "merged",
          merge: { into: "main", runId: ran[0]!.runId, head, sha: head },
        },
      },
    });
    const repository = await dispatch(ReadRepository, {});
    expect(repository.commits.map((commit) => commit.subject)).toContain("feat: add a page");
  });

  it("merges by a merge commit when main moved on", async () => {
    await implemented("Add a footer");
    await commitIn(workshop.target, "header.md", "feat: add a header");
    await landed(1, "footer.md", "feat: add a footer");

    const merged = await revParse(workshop.target, "main");
    const head = await revParse(workshop.target, "issue/1-add-a-footer");
    expect(head).not.toBe(merged);
    expectProjection(issues, {
      issues: { 1: { status: "merged", merge: { head, sha: merged } } },
    });
    const log = (await git(workshop.target, ["log", "-3", "--format=%s"])).trim().split("\n");
    expect(log[0]).toMatch(/^Merge branch 'issue\/1-add-a-footer'/);
    expect(log.slice(1)).toEqual(
      expect.arrayContaining(["feat: add a footer", "feat: add a header"]),
    );
  });

  it("stays implemented when the merge fails", async () => {
    await implemented("Conflict");
    await commitIn(workshop.target, "conflict.md", "feat: trunk version");
    await landed(1, "conflict.md", "feat: issue version");

    expectProjection(issues, {
      issues: {
        1: {
          status: "implemented",
          merge: {
            sha: undefined,
            reason: "The merge into main failed.",
            exit: { finished: false, reason: "exit 1" },
          },
        },
      },
    });
    expect(await isClean(workshop.target)).toBe(true);
  });

  it("merges only a clean worktree with commits on the branch", async () => {
    await implemented("Nothing yet");
    await expectRejected(MergeIssue, { issueNum: 1 }, /Nothing was committed/);

    writeFileSync(join(state(issues).issues[1]!.worktree!, "dirty.md"), "dirty\n");
    await expectRejected(MergeIssue, { issueNum: 1 }, /uncommitted/);
    expectProjection(issues, { issues: { 1: { status: "implemented", merge: undefined } } });
  });

  it("merges only an implemented issue", async () => {
    await dispatch(CreateIssue, {});
    await expectRejected(MergeIssue, { issueNum: 1 }, /not implemented/);
  });
});

const branches = async () =>
  (await git(workshop.target, ["branch", "--format=%(refname:short)"])).trim().split("\n");

describe("deleting an issue", () => {
  it("removes its worktree and its unmerged branch", async () => {
    await implemented("Throw away");
    const { worktree, branch } = state(issues).issues[1]!;
    await commitIn(worktree!, "draft.md", "feat: draft");
    writeFileSync(join(worktree!, "scratch.md"), "scratch\n");

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
    expect(existsSync(worktree!)).toBe(false);
    expect(await branches()).not.toContain(branch);
    expect(await git(workshop.target, ["worktree", "list"])).not.toContain(worktree);
  });

  it("keeps a merged issue's commits on the trunk", async () => {
    await implemented("Keep me");
    await landed(1, "kept.md", "feat: keep me");
    const { branch, merge } = state(issues).issues[1]!;

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(await branches()).not.toContain(branch);
    expect(await revParse(workshop.target, "main")).toBe(merge?.sha);
  });

  it("deletes an issue that was never started", async () => {
    await dispatch(CreateIssue, {});
    await dispatch(DeleteIssue, { issueNum: 1 });
    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("deletes an issue whose worktree is already gone", async () => {
    await implemented("Gone");
    const { worktree, branch } = state(issues).issues[1]!;
    await git(workshop.target, ["worktree", "remove", "--force", worktree!]);
    await dispatch(DeleteIssue, { issueNum: 1 });
    expect(await branches()).not.toContain(branch);
  });

  it("stops claude while it is still working", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Busy" });
    await vi.waitFor(() => expect(state(issues).issues[1]?.runId).toBeDefined());
    const { worktree } = state(issues).issues[1]!;

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
    expect(existsSync(worktree!)).toBe(false);
  });

  it("stops claude and the preview together", async () => {
    steps(() => new Promise(() => {}));
    await dispatch(CreateIssue, {});
    await dispatch(ImplementIssue, { issueNum: 1, title: "Preview then delete" });
    await dispatch(PreviewIssue, { issueNum: 1 });
    await vi.waitFor(() => {
      const issue = state(issues).issues[1]!;
      expect(issue.runId).toBeDefined();
      expect(issue.preview?.runId).toBeDefined();
    });

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
  });

  it("stops a running commit", async () => {
    await implemented("Delete while committing");
    writeFileSync(join(state(issues).issues[1]!.worktree!, "busy.md"), "busy\n");
    steps(() => new Promise(() => {}));
    await dispatch(CommitIssue, { issueNum: 1 });
    await vi.waitFor(() => expect(state(issues).issues[1]!.commit?.runId).toBeDefined());

    await dispatch(DeleteIssue, { issueNum: 1 });

    expect(state(issues).issues[1]).toBeUndefined();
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
    await implemented("Here");
    await implemented("Gone");
    const here = state(issues).issues[1]!.worktree!;
    const gone = state(issues).issues[2]!.worktree!;
    rmSync(gone, { recursive: true, force: true });

    const repository = await dispatch(ReadRepository, {});

    expect(repository.worktrees).toContain(here);
    expect(repository.worktrees).not.toContain(gone);
    await expectRejected(PreviewIssue, { issueNum: 2 }, /is gone/);
  });
});
