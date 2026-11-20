import { defineHandler } from "stelisjs";
import { CreateIssue } from "../../commands/commands.ts";
import { IssueCreated } from "../../events/events.ts";
import { issueList } from "../../projections/issueListProjection.ts";

export default defineHandler({
  trigger: CreateIssue,
  handler: async (_, { getState, emit }) => {
    const issueNum = (await getState(issueList)).last + 1;
    await emit(IssueCreated.create({ issueNum }));
    return { issueNum };
  },
});
