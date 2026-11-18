import { defineHandler, stelisCommands } from "stelisjs";
import { UpdateIssueTitle } from "../../commands/commands.ts";
import { workshop } from "../../project.config.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { issueValues } from "../../projections/issuesSelectors.ts";
import { titleSession } from "../../sessions/sessionTypes.ts";

export default defineHandler({
  trigger: UpdateIssueTitle,
  concurrency: { limit: 1, key: ({ payload }) => payload.issueNum },
  handler: async ({ payload: { issueNum } }, ctx) => {
    const { findIssue } = await ctx.getState(issues);
    const ran = await stelisCommands.RunAgentSession.send({
      sessionType: titleSession.id,
      cwd: workshop.root,
      values: issueValues(findIssue(issueNum)),
    });
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    await ctx.kill(ran.result!.runId);
  },
});
