import { defineHandler } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { commitStage, issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { git, isClean, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { readPrompt } from "../../prompts.ts";
import { checkIfIssueIsReady, issueText, sessionOf, takeTurn, worktreeOf } from "../../workshop.ts";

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
    const worktree = worktreeOf(issue);
    const session = sessionOf(issue, payload.session);
    const stage = commitStage(issue);

    if (!stage || (await isClean(worktree))) return { outcome: "skipped" };

    await git(worktree, ["add", "-A"]);
    const turn = await takeTurn(ctx, {
      issue,
      session,
      forStep: stepId,
      prompt: readPrompt(stage.prompt, {
        issue: issueText(issue),
        mainBranch: workshop.mainBranch,
      }),
    });
    if (!turn) return { outcome: "failed", output: "Claude was stopped before committing." };

    if (turn.outcome === "failed")
      return { outcome: "failed", output: "Claude exited before committing." };

    if (!(await isClean(worktree)))
      return {
        outcome: "failed",
        output: turn.message ?? "Claude ended its turn with uncommitted changes in the worktree.",
      };

    return { outcome: "done", sha: await revParse(worktree, "HEAD") };
  },
});
