import { defineHandler } from "stelisjs";
import { CreateIssue } from "../commands/commands.ts";
import { IssueCreated } from "../events/events.ts";
import { issues } from "../projections/issues.ts";

export default defineHandler({
  trigger: CreateIssue,
  concurrency: { limit: 1 },
  handler: async (_, { getState, emit }) => {
    const state = await getState(issues);
    const issueNum = state.last + 1;
    await emit(IssueCreated.create({ issueNum }));
    return { issueNum };
  },
});
