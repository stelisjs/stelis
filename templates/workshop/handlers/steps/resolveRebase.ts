import { defineHandler } from "stelisjs";
import { ResolveRebase } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { rebaseInProgress, rebaseOnto, rebaseTarget } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  checkIfIssueIsReady,
  finishRebase,
  issueText,
  resolvePrompt,
  sessionOf,
  takeTurn,
  worktreeOf,
} from "../../workshop.ts";

export default defineHandler({
  trigger: ResolveRebase,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const worktree = worktreeOf(issue);
    const session = sessionOf(issue, payload.session);
    if (!(await rebaseInProgress(worktree))) throw new Error("No rebase is in progress.");

    const base = await rebaseOnto(worktree);
    const onto = await rebaseTarget(worktree, workshop.mainBranch);
    await takeTurn(ctx, {
      issue,
      session,
      forStep: stepId,
      prompt: resolvePrompt(issueText(issue), onto),
    });
    return finishRebase(ctx, { issueNum, stepId, worktree, base });
  },
});
