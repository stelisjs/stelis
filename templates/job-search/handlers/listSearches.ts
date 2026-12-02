import { defineHandler } from "stelisjs";
import { ListSearches } from "../commands/commands.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: ListSearches,
  handler: async (_, { getState }) => {
    const state = await getState(jobSearchProjection);
    return {
      searches: Object.values(state.searches)
        .filter(({ active }) => active)
        .map(({ searchNum, name, criteria }) => ({
          searchNum,
          name,
          criteria,
        })),
    };
  },
});
