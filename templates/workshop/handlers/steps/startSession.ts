import { defineHandler } from "stelisjs";
import { StartSession } from "../../commands/commands.ts";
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
  trigger: StartSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    const { outcome, message } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: { issueNum, stepId, forStep: payload.forStep },
      prompt: sessionPrompt(issueNum, payload),
    });
    if (outcome === "stopped") {
      return;
    }

    return outcome === "done"
      ? { outcome, message }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});
