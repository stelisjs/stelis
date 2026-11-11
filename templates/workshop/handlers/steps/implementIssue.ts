import { defineHandler } from "stelisjs";
import { ImplementIssue } from "../../commands/commands.ts";
import { IssueImplemented } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  implementPrompt,
  issueText,
  runAgent,
} from "../../workshop.ts";

export default defineHandler({
  trigger: ImplementIssue,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id: stepId, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);
    const claude = payload.claude ?? issue.claude ?? {};

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(claude),
      tags: ({ runId }) => ({ issueNum, stepId, sessionId: runId }),
      prompt: implementPrompt(issueText(issue)),
    });
    if (outcome === "stopped") return;
    if (outcome === "failed") return { outcome, output: "Claude exited before its turn ended." };

    await ctx.emit(IssueImplemented.create({ issueNum, stepId }));
    return { outcome };
  },
});
