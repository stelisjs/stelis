import { existsSync } from "node:fs";
import { join } from "node:path";
import type { HandlerContext } from "stelisjs";
import { jobSearch } from "../job-search.config.ts";
import { jobAds, type Ad } from "../projections/jobAds.ts";
import { jobSearchProjection, type Job } from "../projections/jobSearch.ts";

type Reads = Pick<HandlerContext, "getState">;

export async function readAd({ getState }: Reads, jobNum: number): Promise<Ad> {
  const state = await getState(jobAds);
  const ad = state.ads[jobNum];
  if (ad === undefined) {
    throw new Error(`There is no job ad #${jobNum}.`);
  }
  return ad;
}

export async function readJob(
  { getState }: Reads,
  jobNum: number,
): Promise<Job | undefined> {
  const state = await getState(jobSearchProjection);
  return state.jobs[jobNum];
}

export const jobDirectoryOf = (job: Pick<Job, "directory">) =>
  `${jobSearch.jobDirectory}/${job.directory}`;

export const jobPathOf = (job: Pick<Job, "directory" | "worktree">) =>
  join(job.worktree, jobDirectoryOf(job));

export async function readJobAtStage(ctx: Reads, jobNum: number): Promise<Job> {
  const job = await readJob(ctx, jobNum);
  if (job === undefined) {
    throw new Error(`Job #${jobNum} has no thread.`);
  }
  if (!existsSync(job.worktree)) {
    throw new Error(`The worktree ${job.worktree} is gone.`);
  }
  return job;
}
