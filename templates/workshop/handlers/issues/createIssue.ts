import { defineHandler } from "stelisjs";
import { CreateIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default defineHandler({
  trigger: CreateIssue,
  handler: async ({ payload: { dependencyOf } }, { getState, emit }) => {
    const state = await getState(issueList);
    if (dependencyOf !== undefined) {
      state.findIssue(dependencyOf);
    }
    const issueNum = state.last + 1;
    await emit(IssueCreated.create({ issueNum, dependencyOf }));
    return { issueNum };
  },
});
