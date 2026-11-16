import { defineHandler } from "stelisjs";
import { StartSession } from "../../commands/commands.ts";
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

    const { outcome, message } = await runIssueSession(
      ctx,
      issue,
      sessionTypeNamed(payload.sessionType),
      {
        ...(payload.claude ?? issue.claude),
        values: { issueNum: String(issueNum), ...payload.values },
        prompt: sessionPrompt(issueNum, payload),
        tags: { issueNum, stepId, forStep: payload.forStep },
      },
    );
    if (outcome === "stopped") {
      return;
    }

    return outcome === "done"
      ? { outcome, message }
      : { outcome, output: "Claude exited before its turn ended." };
  },
});
