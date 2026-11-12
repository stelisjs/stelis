import { defineHandler } from "stelisjs";
import { RunStage } from "../../commands/commands.ts";
import { StageFinished } from "../../events/events.ts";
import { issues, stageOptions, stagesOf } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  issueText,
  runAgent,
} from "../../workshop.ts";
import { readPrompt } from "../../prompts.ts";

export default defineHandler({
  trigger: RunStage,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const found = stagesOf(issue)[stage];
    if (!found || found.kind === "approval") throw new Error("There is no such agent stage.");

    const { outcome, message } = await runAgent(ctx, issue, {
      flags: agentFlags(stageOptions(issue, found)),
      tags: { issueNum, stepId },
      prompt: readPrompt(found.prompt, {
        issue: issueText(issue),
        plan: issue.steps.findLast((step) => step.step === "plan")?.message ?? "",
      }),
    });
    if (outcome === "stopped") return;
    if (outcome === "failed") return { outcome, output: "Claude exited before its turn ended." };
    await ctx.emit(StageFinished.create({ issueNum, stage }));
    return { outcome, message };
  },
});
