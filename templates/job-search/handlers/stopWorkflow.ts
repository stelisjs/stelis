import { defineHandler, StopWorkflow as StopWorkflowRun } from "stelisjs";
import { StopWorkflow } from "../commands/commands.ts";
import { jobSearchProjection, workflowOf } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: StopWorkflow,
  handler: async ({ payload: { jobNum } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    const job = state.jobs[jobNum];
    if (job === undefined) {
      throw new Error(`Job #${jobNum} has no thread.`);
    }
    const run = workflowOf(state, job);
    if (run !== undefined) {
      await StopWorkflowRun.call({ workflowRunId: run.workflowRunId });
    }
  },
});
