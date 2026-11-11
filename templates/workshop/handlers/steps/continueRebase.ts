import { defineHandler } from "stelisjs";
import { ContinueRebase } from "../../commands/commands.ts";
import { IssueRebased } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { isAncestor, rebaseInProgress, rebaseTarget, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { agentFlags, checkIfIssueIsReady, runAgent, worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: ContinueRebase,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId, onto } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      resume: sessionId,
    });
    if (outcome === "stopped") return;

    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, workshop.mainBranch);
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, onto, sha)))
      return {
        outcome: "failed",
        output: `The rebase was aborted; the branch is not on ${target}.`,
      };

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base: onto, sha }));
    return { outcome: "done" };
  },
});
