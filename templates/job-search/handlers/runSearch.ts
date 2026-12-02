import { defineHandler, PostSystemMessage } from "stelisjs";
import { RunSearch } from "../commands/commands.ts";
import { SearchRunStarted } from "../events/events.ts";
import { RESEARCHER } from "../events/schema.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: RunSearch,
  concurrency: { limit: 1, key: (command) => command.payload.searchNum },
  handler: async ({ payload: { searchNum } }, { getState, emit }) => {
    const state = await getState(jobSearchProjection);
    const search = state.searches[searchNum];
    if (search === undefined) {
      throw new Error(`There is no search #${searchNum}.`);
    }
    if (search.running) {
      throw new Error(`Search #${searchNum} is running.`);
    }
    await emit(SearchRunStarted.create({ searchNum }));
    await PostSystemMessage.call({
      ...search.thread,
      content: `@${RESEARCHER} run this search: ${search.name}\n\n${search.criteria}`,
      mentions: [RESEARCHER],
    });
  },
});
