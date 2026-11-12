import { defineHandler } from "stelisjs";
import { ApproveStage } from "../../commands/commands.ts";
import { StageFinished } from "../../events/events.ts";
import { issues, openClaude, pendingStage, stageStep, stagesOf } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import { checkIfIssueIsReady } from "../../workshop.ts";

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
    if (stagesOf(issue)[stage]?.kind !== "approval") throw new Error("There is no such approval.");
    const reviewed = stageStep(issue, stage - 1);
    if (reviewed?.status !== "done" || openClaude(reviewed))
      throw new Error("The stage to approve has not finished.");
    if (pendingStage(issue) !== stage) throw new Error("The stage is already approved.");

    await ctx.emit(StageFinished.create({ issueNum, stage }));
    return { outcome: "done" };
  },
});
