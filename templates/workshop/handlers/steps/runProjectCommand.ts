import { defineHandler, ExecuteCliCommand } from "stelisjs";
import { RunProjectCommand } from "../../commands/commands.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { checkIfIssueIsReady, endStage, worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: RunProjectCommand,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx): Promise<StepResult> => {
    const { issueNum, stage, command } = payload;
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);

    const ran = await ExecuteCliCommand.send({ cwd: worktreeOf(issue), command });
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    const { exitCode, output } = ran.result!;
    return endStage(
      ctx,
      { issueNum, stage },
      exitCode === 0 ? { outcome: "done" } : { outcome: "failed", output: output.trim() },
    );
  },
});
