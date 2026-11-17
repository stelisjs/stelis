import { defineHandler, stelisCommands } from "stelisjs";
import { UpdateIssueTitle } from "../../commands/commands.ts";
import { workshop } from "../../project.config.ts";
import { titleSession } from "../../sessions/sessionTypes.ts";

export default defineHandler({
  trigger: UpdateIssueTitle,
  concurrency: { limit: 1, key: ({ payload }) => payload.issueNum },
  handler: async ({ payload: { issueNum } }, ctx) => {
    const ran = await ctx.sendCommand(
      stelisCommands.RunAgentSession.create({
        sessionType: titleSession.id,
        cwd: workshop.root,
        values: { issueNum: String(issueNum) },
        tags: { issueNum },
      }),
    );
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
    await ctx.kill(ran.result!.runId);
  },
});
