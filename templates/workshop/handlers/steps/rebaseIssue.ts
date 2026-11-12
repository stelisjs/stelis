import { join } from "node:path";
import { defineHandler, sh } from "stelisjs";
import { RebaseIssue } from "../../commands/commands.ts";
import { RebaseFailed } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { rebaseInProgress } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { checkIfIssueIsReady, finishRebase, worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: RebaseIssue,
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

    const { exitCode } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: sh`node ${join(workshop.root, "scripts/rebase.ts")} ${workshop.mainBranch}`,
    });

    if (exitCode !== 0 && !(await rebaseInProgress(worktree))) {
      const reason = "The rebase failed.";
      await ctx.emit(RebaseFailed.create({ issueNum, stepId, reason }));
      return { outcome: "failed", output: reason };
    }
    return finishRebase(ctx, { issueNum, stepId, worktree });
  },
});
