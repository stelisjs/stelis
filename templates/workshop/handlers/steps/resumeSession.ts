import { defineHandler } from "stelisjs";
import { ResumeSession } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  runAgent,
  sessionPrompt,
} from "../../workshop.ts";

export default defineHandler({
  trigger: ResumeSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    const { outcome, message } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, forStep: payload.forStep },
      prompt: sessionPrompt(issueNum, payload),
      resume: sessionId,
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
