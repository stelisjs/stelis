import { defineHandler } from "stelisjs";
import { SaveSearch } from "../commands/commands.ts";
import { SearchSaved } from "../events/events.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: SaveSearch,
  concurrency: { limit: 1 },
  handler: async ({ payload }, { getState, emit }) => {
    const { searchNum: saved, ...search } = payload;
    const state = await getState(jobSearchProjection);
    if (saved !== undefined && state.searches[saved] === undefined) {
      throw new Error(`There is no search #${saved}.`);
    }
    const searchNum =
      saved ?? Math.max(0, ...Object.keys(state.searches).map(Number)) + 1;
    await emit(SearchSaved.create({ ...search, searchNum }));
    return { searchNum };
  },
});
