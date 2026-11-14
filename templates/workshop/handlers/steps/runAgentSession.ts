import { defineHandler } from "stelisjs";
import { RunAgentSession } from "../../commands/commands.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { sessionToResume } from "../../projections/issuesSelectors.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  endStage,
  failurePrompt,
  issueText,
  runAgent,
} from "../../workshop.ts";
import { readPrompt } from "../../prompts.ts";

export default defineHandler({
  trigger: RunAgentSession,
  concurrency: {
    limit: 1,
    key: (command) => command.payload.issueNum,
  },
  handler: async ({ id, payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stage, promptTemplate, failure } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    const resumed = sessionToResume(issue, payload.session);
    const prompt = failure
      ? failurePrompt(issue, promptTemplate, failure.stage, failure.output)
      : readPrompt(promptTemplate, {
          issue: issueText(issue),
          issueNum: String(issueNum),
          ...(issue.plan === undefined ? {} : { plan: issue.plan }),
        });

    const { outcome, message } = await runAgent(ctx, issue, {
      flags: agentFlags(resumed ? (resumed.claude ?? {}) : { ...issue.claude, ...payload.claude }),
      tags: { issueNum, stepId: resumed?.stepId ?? id },
      prompt,
      resume: resumed?.sessionId,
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
