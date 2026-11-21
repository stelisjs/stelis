import { defineHandler } from "stelisjs";
import { RemoveIssueDependency } from "../../commands/commands.ts";
import { IssueDependencyRemoved } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default defineHandler({
  trigger: RemoveIssueDependency,
  handler: async ({ payload: { issueNum, dependsOn } }, { getState, emit }) => {
    const state = await getState(issueList);
    state.findIssue(issueNum);
    if (state.findIssue(dependsOn).parent !== issueNum) {
      return;
    }
    await emit(IssueDependencyRemoved.create({ issueNum, dependsOn }));
  },
});
