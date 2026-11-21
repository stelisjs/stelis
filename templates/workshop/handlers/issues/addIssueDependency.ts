import { defineHandler } from "stelisjs";
import { AddIssueDependency } from "../../commands/commands.ts";
import { IssueDependencyAdded } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";
import { lineage } from "../../projections/issuesSelectors.ts";

export default defineHandler({
  trigger: AddIssueDependency,
  handler: async ({ payload: { issueNum, dependsOn } }, { getState, emit }) => {
    const state = await getState(issueList);
    state.findIssue(issueNum);
    const dependency = state.findIssue(dependsOn);
    if (issueNum === dependsOn) {
      throw new Error(`Issue #${issueNum} cannot depend on itself.`);
    }
    if (lineage(state.issues, issueNum).includes(dependsOn)) {
      throw new Error(
        `Issue #${issueNum} cannot depend on #${dependsOn}: #${dependsOn} already depends on #${issueNum}.`,
      );
    }
    if (dependency.parent === issueNum) {
      return;
    }
    await emit(IssueDependencyAdded.create({ issueNum, dependsOn }));
  },
});
