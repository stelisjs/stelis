import { defineHandler } from "stelisjs";
import { searchWorkflow } from "../bots/workflows.ts";
import { RunSearches } from "../commands/commands.ts";
import { jobSearch } from "../job-search.config.ts";
import { jobSearchProjection, searchRunOf } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: RunSearches,
  concurrency: { limit: 1 },
  handler: async ({ payload: { scenarios } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    if (!Object.values(state.searches).some(({ active }) => active)) {
      throw new Error("There is no active search.");
    }
    if (searchRunOf(state)?.status === "running") {
      throw new Error("The searches are running.");
    }
    await searchWorkflow.start({
      cwd: jobSearch.target,
      input: {},
      ...(scenarios === undefined ? {} : { only: scenarios }),
    });
  },
});
