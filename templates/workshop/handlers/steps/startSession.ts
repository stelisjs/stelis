import { defineHandler } from "stelisjs";
import { StartSession } from "../../commands/commands.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  runAgent,
} from "../../workshop.ts";

export default defineHandler({
  trigger: StartSession,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, prompt } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt,
    });
    if (outcome === "stopped") return;

    return outcome === "done"
      ? { outcome }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});
