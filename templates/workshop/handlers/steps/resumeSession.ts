import { defineHandler } from "stelisjs";
import { ResumeSession } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import { sessionTypeNamed } from "../../sessions/sessionTypes.ts";
import {
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  runIssueSession,
  sessionPrompt,
} from "../../workshop.ts";

export default defineHandler({
  trigger: ResumeSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId, values } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    const step = issue.steps.find((step) => step.stepId === stepId);
    const type = sessionTypeNamed(payload.sessionType ?? step?.sessionType ?? "session");
    const prompt = sessionPrompt(issueNum, payload) ?? (values ? undefined : "");
    const { outcome, message } = await runIssueSession(ctx, issue, type, {
      ...payload.claude,
      values: { issueNum: String(issueNum), ...values },
      prompt,
      resume: sessionId,
      tags: { issueNum, stepId, forStep: payload.forStep },
    });
    if (outcome === "stopped") {
      return;
    }
    if (outcome === "failed") {
      return { outcome, output: "Claude exited before its turn ended." };
    }
    return { outcome, message };
  },
});
