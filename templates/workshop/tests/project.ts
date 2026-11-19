import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ApprovalType, ClaudeOptions } from "../events/schema.ts";
import type { StageConfig } from "../workflows.ts";
import type { Workshop } from "../workshop.ts";

Object.assign(process.env, {
  GIT_AUTHOR_NAME: "Workshop",
  GIT_AUTHOR_EMAIL: "workshop@example.com",
  GIT_COMMITTER_NAME: "Workshop",
  GIT_COMMITTER_EMAIL: "workshop@example.com",
});

function targetRepository(): string {
  const target = join(mkdtempSync(join(realpathSync(tmpdir()), "workshop-")), "app");
  mkdirSync(target, { recursive: true });
  writeFileSync(join(target, "README.md"), "# app\n");
  const git = (...args: string[]) => execFileSync("git", ["-C", target, ...args]);
  git("init", "--quiet", "--initial-branch=main");
  git("add", "-A");
  git("commit", "--quiet", "-m", "Start");
  return target;
}

export async function testProject(): Promise<{ workshop: Workshop }> {
  const { CommitIssue, MergeIssue, RequestApproval, RunIssueSession } =
    await import("../commands/commands.ts");
  const target = targetRepository();
  const root = resolve(fileURLToPath(import.meta.url), "../..");
  const agent = (sessionType: string, claude?: ClaudeOptions): StageConfig => ({
    command: ({ issueNum }) => RunIssueSession.create({ issueNum, sessionType, claude }),
  });
  const approval = (type?: ApprovalType): StageConfig => ({
    command: ({ issueNum }) => RequestApproval.create({ issueNum, type }),
  });
  const commit: StageConfig = {
    command: ({ issueNum }) => CommitIssue.create({ issueNum, sessionType: "commit" }),
  };
  const merge: StageConfig = {
    command: ({ issueNum, branch = "", worktree = "" }) =>
      MergeIssue.create({
        issueNum,
        command: `node ${join(root, "scripts/merge.ts")} ${branch} ${worktree}`,
      }),
    onFail: "commit",
  };
  const workshop: Workshop = {
    root,
    target,
    mainBranch: "main",
    worktreeRoot: `${target}.worktrees`,
    port: 4234,
    uiPort: 4236,
    url: "http://localhost:4234",
    db: "postgres://stelis:stelis@localhost:5433/workshop",
    recordings: [".stelis/recordings"],
    workflows: [
      {
        id: "implement",
        name: "Implement",
        stages: {
          implement: agent("implement"),
          approveWork: approval(),
          commit,
          approveChanges: approval("review"),
          merge,
        },
      },
      {
        id: "implement-review",
        name: "Implement, review",
        stages: {
          implement: agent("implement", { model: "opus" }),
          review: agent("review", { model: "opus" }),
          approveWork: approval(),
          commit,
          approveChanges: approval("review"),
          merge,
        },
      },
      {
        id: "plan-implement-review",
        name: "Plan, approve, implement, review",
        stages: {
          plan: agent("plan", { model: "fable" }),
          approvePlan: approval("plan"),
          implement: agent("implementPlan", { model: "opus" }),
          review: agent("reviewPlan", { model: "fable" }),
          approveWork: approval(),
          commit,
          approveChanges: approval("review"),
          merge,
        },
      },
      {
        id: "markdown",
        name: "Markdown",
        worktree: false,
        stages: { document: agent("markdown"), read: approval("markdown") },
      },
    ],
  };
  return { workshop };
}
