import { existsSync } from "node:fs";
import { join } from "node:path";
import type { HandlerContext } from "stelisjs";
import { jobSearch } from "../job-search.config.ts";
import { jobAds, type Ad } from "../projections/jobAds.ts";
import type { Workspace } from "../events/schema.ts";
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

export const jobDirectoryOf = ({ directory }: Pick<Workspace, "directory">) =>
  `${jobSearch.jobDirectory}/${directory}`;

export const jobPathOf = (workspace: Workspace) =>
  join(workspace.worktree, jobDirectoryOf(workspace));

export async function readJobAtStage(ctx: Reads, jobNum: number): Promise<Job> {
  const job = await readJob(ctx, jobNum);
  if (job === undefined) {
    throw new Error(`Job #${jobNum} has no worktree.`);
  }
  if (!existsSync(job.workspace.worktree)) {
    throw new Error(`The worktree ${job.workspace.worktree} is gone.`);
  }
  return job;
}
