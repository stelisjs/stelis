import { defineHandler, PostSystemMessage } from "stelisjs";
import { SaveSearch } from "../commands/commands.ts";
import { SearchSaved } from "../events/events.ts";
import { SEARCHES_CHANNEL } from "../events/schema.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: SaveSearch,
  concurrency: { limit: 1 },
  handler: async ({ payload }, { getState, emit }) => {
    const { searchNum: saved, ...search } = payload;
    const state = await getState(jobSearchProjection);
    if (saved !== undefined) {
      const known = state.searches[saved];
      if (known === undefined) {
        throw new Error(`There is no search #${saved}.`);
      }
      await emit(
        SearchSaved.create({
          ...search,
          searchNum: saved,
          thread: known.thread,
        }),
      );
      return { searchNum: saved };
    }
    const searchNum =
      Math.max(0, ...Object.keys(state.searches).map(Number)) + 1;
    const { channelId, messageId } = await PostSystemMessage.call({
      channelId: SEARCHES_CHANNEL,
      content: `Search #${searchNum}`,
    });
    await emit(
      SearchSaved.create({
        ...search,
        searchNum,
        thread: { channelId, threadId: messageId },
      }),
    );
    return { searchNum };
  },
});
