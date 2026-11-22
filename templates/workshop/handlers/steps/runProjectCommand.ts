import { defineHandler, ExecuteCliCommand } from "stelisjs";
import { RunProjectCommand } from "../../commands/commands.ts";
import { StepStarted } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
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
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const cwd = worktreeOf(issue);
    const step = stage ?? "command";
    await ctx.emit(
      StepStarted.create({
        issueNum,
        stepId,
        step,
        kind: "command",
        stage: step,
      }),
    );

    const ran = await ExecuteCliCommand.send({ cwd, command });
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    const { exitCode, output } = ran.result!;
    return endStage(
      ctx,
      { issueNum, stepId, stage },
      exitCode === 0
        ? { outcome: "done" }
        : { outcome: "failed", output: output.trim() },
    );
  },
});
