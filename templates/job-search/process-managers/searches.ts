import { cron, defineProcessManager } from "stelisjs";
import { ChannelMessageSent } from "stelisjs/events";
import { Deduplicate, OpenJobThread, RunSearch } from "../commands/commands.ts";
import { JobAdStatusSet } from "../events/events.ts";
import { RESEARCHER, SEARCHES_CHANNEL } from "../events/schema.ts";
import { jobSearch } from "../job-search.config.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";

export const runSchedule = defineProcessManager({
  trigger: cron(jobSearch.schedule),
  handler: async (_, { getState }) => {
    const state = await getState(jobSearchProjection);
    for (const { searchNum, active, running } of Object.values(
      state.searches,
    )) {
      if (active && !running) {
        await RunSearch.send({ searchNum }, { await: false });
      }
    }
  },
});

export const deduplicateAfterSearch = defineProcessManager({
  trigger: ChannelMessageSent,
  where: ({ payload }) =>
    payload.done === true &&
    payload.authorId === RESEARCHER &&
    payload.channelId === SEARCHES_CHANNEL,
  handler: async () => {
    await Deduplicate.send({}, { await: false });
  },
});

export const openThreadOnShortlist = defineProcessManager({
  trigger: JobAdStatusSet,
  where: ({ payload }) => payload.status === "shortlisted",
  handler: async ({ payload: { jobNum } }) => {
    await OpenJobThread.send({ jobNum }, { await: false });
  },
});
