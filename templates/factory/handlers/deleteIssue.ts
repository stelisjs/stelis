import { defineHandler } from "stelisjs";
import { DeleteIssue } from "../commands/commands.ts";
import { IssueDeleted } from "../events/events.ts";
import { readIssue } from "../utils/readIssue.ts";
import { factory } from "../factory.config.ts";
import { deleteBranch, removeWorktree } from "../git/git.ts";

export default defineHandler({
  trigger: DeleteIssue,
  concurrency: { limit: 1, key: (command) => command.payload.issueNum },
  handler: async ({ payload }, ctx) => {
    const issue = await readIssue(ctx, payload.issueNum);
    await ctx.emit(IssueDeleted.create({ issueNum: issue.issueNum }));
    for (const { status, runId } of issue.steps) {
      if (status === "running" && runId !== undefined) {
        await ctx.kill(runId);
      }
    }
    if (issue.worktree !== undefined) {
      await removeWorktree(factory.target, issue.worktree);
    }
    if (issue.branch !== undefined) {
      await deleteBranch(factory.target, issue.branch);
    }
  },
});
