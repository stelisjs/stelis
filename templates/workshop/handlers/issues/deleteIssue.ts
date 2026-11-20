import { defineHandler } from "stelisjs";
import { DeleteIssue } from "../../commands/commands.ts";
import { IssueDeleted } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { deleteBranch, removeWorktree } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";
import { closeSessions } from "../../workshop.ts";

export default defineHandler({
  trigger: DeleteIssue,
  handler: async ({ payload }, ctx) => {
    const { findIssue } = await ctx.getState(issueList);
    const issue = findIssue(payload.issueNum);
    await closeSessions(ctx, issue);
    if (issue.worktree) {
      await removeWorktree(workshop.target, issue.worktree);
    }
    if (issue.branch) {
      await deleteBranch(workshop.target, issue.branch);
    }
    await ctx.emit(IssueDeleted.create({ issueNum: issue.issueNum }));
  },
});
