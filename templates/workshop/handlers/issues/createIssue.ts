import { defineHandler } from "stelisjs";
import { CreateIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default defineHandler({
  trigger: CreateIssue,
  handler: async ({ payload: { parent } }, { getState, emit }) => {
    const state = await getState(issueList);
    if (parent !== undefined) {
      state.findIssue(parent);
    }
    const issueNum = state.last + 1;
    await emit(IssueCreated.create({ issueNum, parent }));
    return { issueNum };
  },
});
