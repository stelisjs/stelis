import { defineHandler, StopWorkflow } from "stelisjs";
import { StopSearches } from "../commands/commands.ts";
import { jobSearchProjection, searchRunOf } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: StopSearches,
  handler: async (_, { getState }) => {
    const run = searchRunOf(await getState(jobSearchProjection));
    if (run !== undefined) {
      await StopWorkflow.call({ workflowRunId: run.workflowRunId });
    }
  },
});
