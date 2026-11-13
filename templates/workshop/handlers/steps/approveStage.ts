import { defineHandler } from "stelisjs";
import { ApproveStage } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import {
  approvalPending,
  openClaude,
  stageNamed,
  stepBefore,
} from "../../projections/issuesSelectors.ts";
import { isApproval, type StepResult } from "../../events/schema.ts";
import { checkIfIssueIsReady, endStage } from "../../workshop.ts";

export default defineHandler({
  trigger: ApproveStage,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ payload }, ctx): Promise<StepResult> => {
    const { issueNum, stage } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    const found = stageNamed(issue, stage);
    if (!found || !isApproval(found)) {
      throw new Error("There is no such approval.");
    }
    const reviewed = stepBefore(issue, stage);
    const finished = reviewed?.status === "done" || reviewed?.status === "skipped";
    if (!finished || openClaude(reviewed)) {
      throw new Error("The stage to approve has not finished.");
    }
    if (!approvalPending(issue, stage)) {
      throw new Error("The stage is already approved.");
    }

    return endStage(ctx, { issueNum, stage }, { outcome: "done" });
  },
});
