import { defineHandler } from "stelisjs";
import { DeleteIssue } from "../../commands/commands.ts";
import { IssueDeleted } from "../../events/events.ts";
import { issues } from "../../projections/issuesProjection.ts";
import { deleteBranch, removeWorktree } from "../../git/git.ts";
import { workshop } from "../../project.config.ts";

export default defineHandler({
  trigger: DeleteIssue,
  handler: async ({ payload }, { getState, emit }) => {
    const { findIssue } = await getState(issues);
    const issue = findIssue(payload.issueNum);
    if (issue.worktree) {
      await removeWorktree(workshop.target, issue.worktree);
    }
    if (issue.branch) {
      await deleteBranch(workshop.target, issue.branch);
    }
    await emit(IssueDeleted.create({ issueNum: issue.issueNum }));
  },
});
