import { cron, defineProcessManager } from "stelisjs";
import { RunSearches } from "../commands/commands.ts";
import { jobSearch } from "../job-search.config.ts";
import { jobSearchProjection, searchRunOf } from "../projections/jobSearch.ts";

export const runSchedule = defineProcessManager({
  trigger: cron(jobSearch.schedule),
  handler: async (_, { getState }) => {
    const state = await getState(jobSearchProjection);
    const active = Object.values(state.searches).some(({ active }) => active);
    if (active && searchRunOf(state)?.status !== "running") {
      await RunSearches.send({}, { await: false });
    }
  },
});
