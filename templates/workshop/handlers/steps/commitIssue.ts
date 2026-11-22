import { defineHandler } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { StepStarted } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import type {
  IssueCard,
  IssueStep,
} from "../../projections/issueProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  git,
  isAncestor,
  isClean,
  rebaseInProgress,
  revParse,
} from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  checkIfIssueIsReady,
  endStage,
  servingSession,
  takeTurn,
  worktreeOf,
} from "../../workshop.ts";

interface Commit {
  issue: IssueCard;
  stepId: string;
  worktree: string;
  session: IssueStep | undefined;
  sessionType: string;
}

async function commit({
  issue,
  stepId,
  worktree,
  session,
  sessionType,
}: Commit): Promise<StepResult> {
  const { mainBranch } = workshop;
  const rebased = () => isAncestor(worktree, mainBranch, "HEAD");

  if (await isClean(worktree)) {
    if (await rebased()) {
      return { outcome: "skipped" };
    }
  } else {
    await git(worktree, ["add", "-A"]);
  }

  const turn = await takeTurn({
    issue,
    session,
    forStep: stepId,
    sessionType,
    values: { mainBranch },
  });
  if (!turn) {
    return {
      outcome: "failed",
      output: "Claude was stopped before committing.",
    };
  }

  if (turn.outcome === "failed") {
    return { outcome: "failed", output: "Claude exited before committing." };
  }

  const unfinished = (await rebaseInProgress(worktree))
    ? "Claude ended its turn in the middle of a rebase."
    : !(await isClean(worktree))
      ? "Claude ended its turn with uncommitted changes in the worktree."
      : !(await rebased())
        ? `Claude ended its turn without rebasing the branch onto ${mainBranch}.`
        : undefined;
  if (unfinished) {
    return { outcome: "failed", output: turn.message ?? unfinished };
  }

  return { outcome: "done", sha: await revParse(worktree, "HEAD") };
}

export default defineHandler({
  trigger: CommitIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, sessionType } = payload;
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    const session = servingSession(issue, "commit", payload.session);
    const step = stage ?? "commit";
    await ctx.emit(
      StepStarted.create({
        issueNum,
        stepId,
        step,
        kind: "commit",
        stage: step,
      }),
    );
    const result = await commit({
      issue,
      stepId,
      worktree,
      session,
      sessionType,
    });
    return endStage(ctx, { issueNum, stepId, stage }, result);
  },
});
