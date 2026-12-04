import { defineHandler } from "stelisjs";
import { GetJobAd } from "../commands/commands.ts";
import { jobSearchProjection } from "../projections/jobSearch.ts";
import { jobs, rowOf, type JobAdRecord } from "../read-models/jobs.ts";
import { jobDirectoryOf } from "./utils.ts";

export default defineHandler({
  trigger: GetJobAd,
  handler: async ({ payload: { jobNum } }, { readModel, getState }) => {
    const db = await readModel(jobs);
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
    const state = await getState(jobSearchProjection);
    const workspace = state.jobs[jobNum]?.workspace;
    return {
      ...rowOf(record),
      description: record.description,
      checked: record.checked === 1,
      ...(workspace === undefined
        ? {}
        : { directory: jobDirectoryOf(workspace) }),
      duplicates,
    };
  },
});
