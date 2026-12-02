import { cron, defineProcessManager } from "stelisjs";
import { OpenJobThread, RunSearches } from "../commands/commands.ts";
import { JobAdStatusSet } from "../events/events.ts";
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

export const openThreadOnShortlist = defineProcessManager({
  trigger: JobAdStatusSet,
  where: ({ payload }) => payload.status === "shortlisted",
  handler: async ({ payload: { jobNum } }) => {
    await OpenJobThread.send({ jobNum }, { await: false });
  },
});
