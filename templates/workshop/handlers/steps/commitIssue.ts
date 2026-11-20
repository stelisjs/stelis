import { defineHandler } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import type { IssueCard } from "../../projections/issueProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { git, isAncestor, isClean, rebaseInProgress, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  checkIfIssueIsReady,
  endStage,
  servingSession,
  takeTurn,
  worktreeOf,
} from "../../workshop.ts";

async function commit(
  issue: IssueCard,
  stepId: string,
  { session: chosen, sessionType }: { session?: string; sessionType: string },
): Promise<StepResult> {
  const worktree = worktreeOf(issue);
  const { mainBranch } = workshop;
  const session = servingSession(issue, "commit", chosen);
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
    return { outcome: "failed", output: "Claude was stopped before committing." };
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
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const result = await commit(issue, stepId, payload);
    return endStage(ctx, { issueNum, stage: payload.stage }, result);
  },
});
