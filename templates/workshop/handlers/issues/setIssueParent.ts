import { defineHandler } from "stelisjs";
import { SetIssueParent } from "../../commands/commands.ts";
import { IssueParentSet } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { lineage } from "../../projections/issuesSelectors.ts";

export default defineHandler({
  trigger: SetIssueParent,
  handler: async ({ payload: { issueNum, parent } }, { getState, emit }) => {
    const state = await getState(issueList);
    const issue = state.findIssue(issueNum);
    if (parent !== undefined) {
      state.findIssue(parent);
      if (lineage(state.issues, parent).includes(issueNum)) {
        throw new Error(`Issue #${issueNum} cannot go under #${parent}: that would make a loop.`);
      }
    }
    if (issue.parent === parent) {
      return;
    }
    await emit(IssueParentSet.create({ issueNum, parent }));
  },
});
