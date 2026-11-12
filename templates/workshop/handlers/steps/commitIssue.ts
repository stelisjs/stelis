import { defineHandler } from "stelisjs";
import { CommitIssue } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { git, isClean, revParse } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import {
  checkIfIssueIsReady,
  claudeFlags,
  commitPrompt,
  issueText,
  runAgent,
  worktreeOf,
} from "../../workshop.ts";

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

    if (await isClean(worktree)) return { outcome: "skipped" };

    await git(worktree, ["add", "-A"]);
    const { outcome, message } = await runAgent(ctx, issue, {
      flags: claudeFlags({ ...issue.claude, model: "sonnet" }),
      tags: { issueNum, stepId },
      prompt: commitPrompt(issueText(issue), workshop.mainBranch),
    });
    if (outcome === "stopped") return { outcome: "failed" };

    if (outcome === "failed")
      return { outcome: "failed", output: "Claude exited before committing." };

    if (!(await isClean(worktree)))
      return {
        outcome: "failed",
        output: message ?? "Claude ended its turn with uncommitted changes in the worktree.",
      };

    return { outcome: "done", sha: await revParse(worktree, "HEAD") };
  },
});
