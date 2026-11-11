import { join } from "node:path";
import { defineHandler, sh } from "stelisjs";
import { RebaseIssue } from "../../commands/commands.ts";
import { IssueRebased } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { isAncestor, rebaseInProgress, rebaseOnto, rebaseTarget, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  issueText,
  resolvePrompt,
  runAgent,
  worktreeOf,
} from "../../workshop.ts";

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
    const claude = issue.claude ?? {};
    const trunk = workshop.mainBranch;

    const { exitCode } = await ctx.execute({
      cwd: worktree,
      tags: { issueNum, stepId },
      command: sh`node ${join(workshop.root, "scripts/rebase.ts")} ${trunk}`,
    });

    const onto = exitCode === 0 ? undefined : await rebaseOnto(worktree);
    if (exitCode !== 0) {
      if (!onto) return { outcome: "failed", output: "The rebase failed." };
      const { outcome } = await runAgent(ctx, issue, {
        flags: agentFlags(claude),
        tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId, onto }),
        prompt: resolvePrompt(issueText(issue), await rebaseTarget(worktree, trunk)),
      });
      if (outcome === "stopped") return;
    }

    if (await rebaseInProgress(worktree)) return;
    const target = await rebaseTarget(worktree, trunk);
    const base = onto ?? (await revParse(worktree, target));
    const sha = await revParse(worktree, "HEAD");
    if (!(await isAncestor(worktree, base, sha)))
      return {
        outcome: "failed",
        output: `The rebase was aborted; the branch is not on ${target}.`,
      };

    await ctx.emit(IssueRebased.create({ issueNum, onto: target, base, sha }));
    return { outcome: "done" };
  },
});
