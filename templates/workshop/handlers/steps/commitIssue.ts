import { defineHandler, type HandlerContext } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { issues, type Issue, type IssueStep } from "../../projections/issuesProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { git, isAncestor, isClean, rebaseInProgress, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { readPrompt } from "../../prompts.ts";
import { checkIfIssueIsReady, endStage, sessionOf, takeTurn, worktreeOf } from "../../workshop.ts";

const lastCommitSession = (issue: Issue) =>
  issue.steps.findLast((step) => step.kind === "commit" && step.session !== undefined)?.session;

function committer(issue: Issue, session: string | undefined): IssueStep | undefined {
  return session === "new" ? undefined : sessionOf(issue, session ?? lastCommitSession(issue));
}

async function commit(
  ctx: HandlerContext,
  issue: Issue,
  stepId: string,
  { session: chosen, promptTemplate }: { session?: string; promptTemplate: string },
): Promise<StepResult> {
  const worktree = worktreeOf(issue);
  const { mainBranch } = workshop;
  const session = committer(issue, chosen);
  const rebased = () => isAncestor(worktree, mainBranch, "HEAD");

  if (await isClean(worktree)) {
    if (await rebased()) {
      return { outcome: "skipped" };
    }
  } else {
    await git(worktree, ["add", "-A"]);
  }

  const turn = await takeTurn(ctx, {
    issue,
    session,
    forStep: stepId,
    prompt: readPrompt(promptTemplate, { issueNum: String(issue.issueNum), mainBranch }),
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
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const result = await commit(ctx, issue, stepId, payload);
    return endStage(ctx, { issueNum, stage: payload.stage }, result);
  },
});
