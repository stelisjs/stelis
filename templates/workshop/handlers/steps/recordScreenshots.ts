import { defineHandler } from "stelisjs";
import { RecordScreenshots } from "../../commands/commands.ts";
import { StepStarted } from "../../events/events.ts";
import type { StepResult } from "../../events/schema.ts";
import { workshop } from "../../project.config.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { clearScreenshots } from "../../screenshots/screenshots.ts";
import {
  checkIfIssueIsReady,
  endStage,
  servingSession,
  takeTurn,
  worktreeOf,
} from "../../workshop.ts";

export default defineHandler({
  trigger: RecordScreenshots,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult> => {
    const { issueNum, stage, sessionType, claude } = payload;
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const session = servingSession(issue, "screenshots", payload.session);
    const worktree = worktreeOf(issue);
    const step = stage ?? "screenshots";
    await ctx.emit(
      StepStarted.create({
        issueNum,
        stepId,
        step,
        kind: "screenshots",
        stage: step,
      }),
    );
    await clearScreenshots(worktree);

    const turn = await takeTurn({
      issue,
      session,
      forStep: stepId,
      sessionType,
      claude,
      values: { mainBranch: workshop.mainBranch },
    });
    const result: StepResult = !turn
      ? {
          outcome: "failed",
          output: "Claude was stopped before recording the screenshots.",
        }
      : turn.outcome === "failed"
        ? {
            outcome: "failed",
            output: "Claude exited before recording the screenshots.",
          }
        : { outcome: "done", message: turn.message };
    return endStage(ctx, { issueNum, stepId, stage }, result);
  },
});
