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
      tags: issue.tags,
      stages: issue.stages,
      ...(issue.plan === undefined ? {} : { plan: issue.plan }),
      steps: issue.steps.map((step) => ({
        id: step.stepId,
        stage: step.stage,
        status: step.status,
        startedAt: step.startedAt,
        endedAt: step.endedAt,
        session: step.sessionId,
        sha: step.sha,
        message: step.message?.trimStart().split("\n", 3).join("\n"),
      })),
    };
  },
});
