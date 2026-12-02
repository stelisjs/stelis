import { defineHandler } from "stelisjs";
import { AddJobAd } from "../commands/commands.ts";
import { JobAdFound } from "../events/events.ts";
import { jobAds } from "../projections/jobAds.ts";

export default defineHandler({
  trigger: AddJobAd,
  concurrency: { limit: 1 },
  handler: async ({ payload }, { getState, emit }) => {
    const state = await getState(jobAds);
    const jobNum = state.last + 1;
    await emit(JobAdFound.create({ ...payload, jobNum }));
    return { jobNum };
  },
});
