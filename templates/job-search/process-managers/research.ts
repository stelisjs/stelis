import { defineProcessManager } from "stelisjs";
import { StartApplication } from "../commands/commands.ts";
import { JobAdInterestSet } from "../events/events.ts";
import { jobSearchProjection, workflowOf } from "../projections/jobSearch.ts";

export const researchInterestingJobs = defineProcessManager({
  trigger: JobAdInterestSet,
  where: ({ payload }) => payload.interested,
  handler: async ({ payload: { jobNum } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    if (workflowOf(state, { jobNum }) === undefined) {
      await StartApplication.send({ jobNum }, { await: false });
    }
  },
});
