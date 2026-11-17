import { defineHandler, ExecuteCliCommand } from "stelisjs";
import { PreviewIssue } from "../../commands/commands.ts";
import { PreviewStarted } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { stagesOf } from "../../projections/issuesSelectors.ts";
import { worktreeOf } from "../../workshop.ts";

export default defineHandler({
  trigger: PreviewIssue,
  concurrency: { limit: Infinity },
  handler: async ({ payload }, ctx) => {
    const { getState, emit } = ctx;
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    const worktree = worktreeOf(issue);
    const command = stagesOf(issue).find((stage) => stage.preview !== undefined)?.preview;
    if (!command) {
      throw new Error("The issue's workflow has no preview.");
    }
    const { issueNum } = issue;
    await emit(PreviewStarted.create({ issueNum }));
    const ran = await ctx.sendCommand(
      ExecuteCliCommand.create({ cwd: worktree, tags: { issueNum, purpose: "preview" }, command }),
    );
    if (ran.status !== "done") {
      throw new Error(ran.reason);
    }
  },
});
