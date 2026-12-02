import { defineHandler } from "stelisjs";
import { ListUncheckedJobAds } from "../commands/commands.ts";
import { jobs, rowOf, type JobAdRecord } from "../read-models/jobs.ts";

const DESCRIPTION_START = 400;

export default defineHandler({
  trigger: ListUncheckedJobAds,
  handler: async (_, { readModel }) => {
    const db = await readModel(jobs);
    const unchecked = db.query<JobAdRecord>(
      "select * from job_ads where checked = 0 order by job_num",
    );
    return {
      ads: unchecked.map((record) => {
        const { jobNum, title, company, location, country, url, postedAt } =
          rowOf(record);
        return {
          jobNum,
          title,
          company,
          ...(location === undefined ? {} : { location }),
          ...(country === undefined ? {} : { country }),
          url,
          ...(postedAt === undefined ? {} : { postedAt }),
          description: record.description.slice(0, DESCRIPTION_START),
        };
      }),
    };
  },
});
