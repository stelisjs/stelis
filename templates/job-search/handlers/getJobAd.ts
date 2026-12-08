import { defineHandler } from "stelisjs";
import { GetJobAd } from "../commands/commands.ts";
import { jobs, rowOf, type JobAdRecord } from "../read-models/jobs.ts";
import { jobDirectoryOf, readJob } from "./utils.ts";

export default defineHandler({
  trigger: GetJobAd,
  handler: async ({ payload: { jobNum } }, ctx) => {
    const db = await ctx.readModel(jobs);
    const [record] = db.query<JobAdRecord>(
      "select * from job_ads where job_num = ?",
      [jobNum],
    );
    if (record === undefined) {
      throw new Error(`There is no job ad #${jobNum}.`);
    }
    const duplicates = db
      .query<JobAdRecord>(
        "select * from job_ads where duplicate_of = ? order by job_num",
        [jobNum],
      )
      .map(rowOf)
      .map(({ jobNum, url, source, title, company }) => ({
        jobNum,
        url,
        source,
        title,
        company,
      }));
    const job = await readJob(ctx, jobNum);
    const workspace = job?.workspace;
    return {
      ...rowOf(record),
      description: record.description,
      checked: record.checked === 1,
      interested: record.interested === 1,
      ...(workspace === undefined
        ? {}
        : { directory: jobDirectoryOf(workspace) }),
      duplicates,
    };
  },
});
