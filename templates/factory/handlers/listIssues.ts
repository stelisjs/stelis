import { defineHandler } from "stelisjs";
import { ListIssues } from "../commands/commands.ts";
import { issues } from "../projections/issues.ts";

export default defineHandler({
  trigger: ListIssues,
  handler: async (_, { getState }) => {
    const state = await getState(issues);
    return {
      issues: Object.values(state.issues).map(
        ({ issueNum, title, status, tags }) => ({
          issueNum,
          title,
          status,
          tags,
        }),
      ),
    };
  },
});
