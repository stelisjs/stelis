import { defineHandler } from "stelisjs";
import { AddJobAd } from "../commands/commands.ts";
import { JobAdFound } from "../events/events.ts";
import { jobNumbers } from "../projections/jobNumbers.ts";

export default defineHandler({
  trigger: AddJobAd,
  concurrency: { limit: 1 },
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(jobNumbers);
    const jobNum = state.last + 1;
    await emit(JobAdFound.create({ ...payload, jobNum }));
    return { jobNum };
  },
});
