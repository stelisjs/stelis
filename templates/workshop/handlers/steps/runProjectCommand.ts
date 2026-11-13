import { defineHandler } from "stelisjs";
import { RunProjectCommand } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { checkIfIssueIsReady, endStage, worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult> => {
    const { issueNum, stage, command } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);

    const { exitCode, output } = await ctx.execute({
      cwd: worktreeOf(issue),
      tags: { issueNum, stepId },
      command,
    });
    return endStage(
      ctx,
      { issueNum, stage },
      exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() },
    );
  },
});
