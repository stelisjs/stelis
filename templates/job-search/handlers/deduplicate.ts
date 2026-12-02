import { defineHandler, PostSystemMessage } from "stelisjs";
import { Deduplicate } from "../commands/commands.ts";
import { DEDUPLICATOR } from "../events/schema.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export default defineHandler({
  trigger: Deduplicate,
  concurrency: { limit: 1 },
  handler: async (_, { getState }) => {
    const state = await getState(jobSearchProjection);
    if (state.unchecked === 0) {
      return { asked: false };
    }
    await PostSystemMessage.call({
      bot: DEDUPLICATOR,
      content: "check the new ads",
      mentions: [DEDUPLICATOR],
    });
    return { asked: true };
  },
});
