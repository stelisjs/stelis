import { defineHandler } from "stelisjs";
import { CheckJobAd } from "../commands/commands.ts";
import { JobAdChecked } from "../events/events.ts";
import { readAd } from "../utils/jobs.ts";

export default defineHandler({
  trigger: CheckJobAd,
  concurrency: { limit: 1 },
  handler: async ({ payload }, ctx) => {
    const { jobNum, duplicateOf } = payload;
    const ad = await readAd(ctx, jobNum);
    if (ad.checked) {
      throw new Error(`Job ad #${jobNum} is already checked.`);
    }
    if (duplicateOf !== undefined) {
      if (duplicateOf === jobNum) {
        throw new Error(`Job ad #${jobNum} cannot repeat itself.`);
      }
      const original = await readAd(ctx, duplicateOf);
      if (original.duplicateOf !== undefined) {
        throw new Error(
          `Job ad #${duplicateOf} is itself a duplicate of #${original.duplicateOf}; mark #${jobNum} as a duplicate of #${original.duplicateOf}.`,
        );
      }
    }
    await ctx.emit(JobAdChecked.create(payload));
  },
});
