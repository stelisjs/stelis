import { defineHandler } from "stelisjs";
import { ApproveStage } from "../../commands/commands.ts";
import { StepStarted } from "../../events/events.ts";
import { readIssue } from "../../projections/issueProjection.ts";
import {
  awaitedApproval,
  documentOf,
  planOf,
  stageNamed,
  stepOf,
} from "../../projections/issuesSelectors.ts";
import { isApproval, type StepResult } from "../../events/schema.ts";
import { checkIfIssueIsReady, endStage } from "../../workshop.ts";

export default defineHandler({
  trigger: ApproveStage,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult> => {
    const { issueNum, stage } = payload;
    const issue = await readIssue(ctx.getState, issueNum);
    checkIfIssueIsReady(issue);
    const found = stageNamed(issue, stage);
    if (!found || !isApproval(found)) {
      throw new Error("There is no such approval.");
    }
    if (awaitedApproval(issue) !== stage) {
      throw new Error(
        stepOf(issue, stage)?.status === "done"
          ? "The stage is already approved."
          : "The stage to approve has not finished.",
      );
    }
    if (
      (found.approval === "plan" || found.approval === "sketch") &&
      !planOf(issue)
    ) {
      throw new Error("There is no plan to approve.");
    }
    if (found.approval === "sketch" && issue.slides.length === 0) {
      throw new Error("There is no sketch to approve.");
    }
    if (found.approval === "markdown" && !documentOf(issue)) {
      throw new Error("There is no document to approve.");
    }

    await ctx.emit(
      StepStarted.create({
        issueNum,
        stepId,
        step: stage,
        kind: "approval",
        stage,
      }),
    );
    return endStage(ctx, { issueNum, stepId, stage }, { outcome: "done" });
  },
});
