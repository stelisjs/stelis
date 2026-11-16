import { defineHandler } from "stelisjs";
import { RunAgentSession, UpsertPlan } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { feedsPlanApproval, sessionToResume } from "../../projections/issuesSelectors.ts";
import type { StepResult } from "../../events/schema.ts";
import { sessionTypeNamed } from "../../sessions/sessionTypes.ts";
import {
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  endStage,
  failurePrompt,
  runIssueSession,
} from "../../workshop.ts";

export default defineHandler({
  trigger: RunAgentSession,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, failure } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    const resumed = sessionToResume(issue, payload.session);
    const type = sessionTypeNamed(payload.sessionType);
    const { outcome, message } = await runIssueSession(ctx, issue, type, {
      ...(resumed ? resumed.claude : { ...issue.claude, ...payload.claude }),
      values: { issueNum: String(issueNum) },
      prompt: failure ? failurePrompt(issue, failure.stage, failure.output) : undefined,
      resume: resumed?.sessionId,
      tags: { issueNum, stepId: resumed?.stepId ?? id },
      endOn: feedsPlanApproval(issue, stage) ? UpsertPlan : "turn",
    });
    if (outcome === "stopped") {
      return;
    }
    return endStage(
      ctx,
      { issueNum, stage },
      outcome === "failed"
        ? { outcome, output: "Claude exited before its turn ended." }
        : { outcome, message },
    );
  },
});
