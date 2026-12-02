import { defineHandler } from "stelisjs";
import { GetSearch } from "../commands/commands.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: GetSearch,
  handler: async ({ payload: { searchNum } }, { getState }) => {
    const state = await getState(jobSearchProjection);
    const search = state.searches[searchNum];
    if (search === undefined) {
      throw new Error(`There is no search #${searchNum}.`);
    }
    const { name, criteria, active } = search;
    return { name, criteria, active };
  },
});
