import { defineHandler } from "stelisjs";
import { GetIssue } from "../commands/commands.ts";
import { readIssue } from "../utils/readIssue.ts";

export default defineHandler({
  trigger: GetIssue,
  handler: async ({ payload }, ctx) => {
    const issue = await readIssue(ctx, payload.issueNum);
    return {
      title: issue.title,
      text: issue.prompt,
      status: issue.status,
      stages: issue.stages,
      ...(issue.plan === undefined ? {} : { plan: issue.plan }),
      steps: issue.steps.map((step) => ({
        stage: step.stage,
        status: step.status,
        startedAt: step.startedAt,
        endedAt: step.endedAt,
        message: step.message,
        output: step.output,
        session: step.sessionId,
      })),
    };
  },
});
