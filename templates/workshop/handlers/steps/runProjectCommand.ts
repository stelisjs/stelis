import { defineHandler } from "stelisjs";
import { RunProjectCommand } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { workshop } from "../../project.config.ts";
import { checkIfIssueIsReady, worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, command: name } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const cwd = worktreeOf(issue);

    const command = workshop[name];
    if (!command) return { outcome: "skipped" };

    const { exitCode, output } = await ctx.execute({
      cwd,
      tags: { issueNum, stepId },
      command,
    });

    return exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() };
  },
});
