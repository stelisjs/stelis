import { defineHandler } from "stelisjs";
import { SearchJobAds } from "../commands/commands.ts";
import { findJobAds, jobs, rowOf } from "../read-models/jobs.ts";

export default defineHandler({
  trigger: SearchJobAds,
  handler: async ({ payload }, { readModel }) => {
    const db = await readModel(jobs);
    return {
      ads: findJobAds(db, payload)
        .map(rowOf)
        .map(
          ({
            jobNum,
            title,
            company,
            location,
            country,
            url,
            postedAt,
            duplicateOf,
          }) => ({
            jobNum,
            title,
            company,
            ...(location === undefined ? {} : { location }),
            ...(country === undefined ? {} : { country }),
            url,
            ...(postedAt === undefined ? {} : { postedAt }),
            ...(duplicateOf === undefined ? {} : { duplicateOf }),
          }),
        ),
    };
  },
});
