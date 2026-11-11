import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineHandler } from "stelisjs";
import { ResumeSession } from "../../commands/commands.ts";
import { IssueImplemented } from "../../events/events.ts";
import { issues } from "../../events/projection.ts";
import type { StepResult } from "../../events/schema.ts";
import {
  agentFlags,
  checkIfIssueIsReady,
  checkIfWorktreeIsReady,
  failurePrompt,
  LOG_DIR,
  runAgent,
} from "../../workshop.ts";

export default defineHandler({
  trigger: ResumeSession,
  concurrency: {
    limit: 1,
    key: (command) => command.id,
  },
  handler: async ({ payload }, ctx): Promise<StepResult | void> => {
    const { issueNum, stepId, sessionId, failure } = payload;
    const { findIssue } = await ctx.getState(issues);
    const issue = findIssue(issueNum);
    checkIfIssueIsReady(issue);
    checkIfWorktreeIsReady(issue);

    let { prompt } = payload;
    if (prompt === undefined && failure) {
      const log = join(LOG_DIR, `${issueNum}-${failure.step}.log`);
      mkdirSync(LOG_DIR, { recursive: true });
      writeFileSync(log, failure.output);
      prompt = failurePrompt(failure.step, failure.output, log);
    }

    const { outcome } = await runAgent(ctx, issue, {
      flags: agentFlags(payload.claude ?? {}),
      tags: { issueNum, stepId, sessionId },
      prompt,
      resume: sessionId,
    });
    if (outcome === "stopped") return;
    if (outcome === "failed") return { outcome, output: "Claude exited before its turn ended." };

    if (issue.steps.find((step) => step.stepId === stepId)?.step === "implement")
      await ctx.emit(IssueImplemented.create({ issueNum, stepId }));
    return { outcome };
  },
});
