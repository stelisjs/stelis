import { defineHandler } from "stelisjs";
import { SetJobAdStatus } from "../commands/commands.ts";
import { JobAdStatusSet } from "../events/events.ts";
import { readAd } from "../utils/jobs.ts";

export default defineHandler({
  trigger: SetJobAdStatus,
  handler: async ({ payload }, ctx) => {
    await readAd(ctx, payload.jobNum);
    await ctx.emit(JobAdStatusSet.create(payload));
  },
});
