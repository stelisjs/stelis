import { defineHandler, type HandlerContext } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { issues, type Issue } from "../../projections/issuesProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { git, isClean, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { readPrompt } from "../../prompts.ts";
import {
  checkIfIssueIsReady,
  endStage,
  issueText,
  sessionOf,
  takeTurn,
  worktreeOf,
} from "../../workshop.ts";

async function commit(
  ctx: HandlerContext,
  issue: Issue,
  stepId: string,
  { session: sessionStepId, promptTemplate }: { session?: string; promptTemplate: string },
): Promise<StepResult> {
  const worktree = worktreeOf(issue);
  const session = sessionOf(issue, sessionStepId);

  if (await isClean(worktree)) {
    return { outcome: "skipped" };
  }

  await git(worktree, ["add", "-A"]);
  const turn = await takeTurn(ctx, {
    issue,
    session,
    forStep: stepId,
    prompt: readPrompt(promptTemplate, {
      issue: issueText(issue),
      mainBranch: workshop.mainBranch,
    }),
  });
  if (!turn) {
    return { outcome: "failed", output: "Claude was stopped before committing." };
  }

  if (turn.outcome === "failed") {
    return { outcome: "failed", output: "Claude exited before committing." };
  }

  if (!(await isClean(worktree))) {
    return {
      outcome: "failed",
      output: turn.message ?? "Claude ended its turn with uncommitted changes in the worktree.",
    };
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
