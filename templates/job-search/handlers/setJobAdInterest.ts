import { defineHandler } from "stelisjs";
import { SetJobAdInterest } from "../commands/commands.ts";
import { JobAdInterestSet } from "../events/events.ts";
import { readAd } from "./utils.ts";

export default defineHandler({
  trigger: SetJobAdInterest,
  handler: async ({ payload }, ctx) => {
    const ad = await readAd(ctx, payload.jobNum);
    if (ad.interested !== payload.interested) {
      await ctx.emit(JobAdInterestSet.create(payload));
    }
  },
});
