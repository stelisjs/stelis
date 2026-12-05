import { existsSync } from "node:fs";
import { join } from "node:path";
import type { HandlerContext } from "stelisjs";
import { jobSearch } from "../job-search.config.ts";
import { jobAds, type Ad } from "../projections/jobAds.ts";
import type { Workspace } from "../events/schema.ts";
import {
  jobSearchProjection,
  workflowOf,
  type Job,
} from "../projections/jobSearch.ts";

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

function directoryOf(
  jobNum: number,
  { company, title }: Pick<Ad, "company" | "title">,
): string {
  const slug = `${company} ${title}`
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .split(/[\s_-]+/)
    .filter(Boolean)
    .join("-")
    .slice(0, 40)
    .replace(/-+$/, "");
  return slug ? `${jobNum}-${slug}` : `${jobNum}`;
}

export function workspaceOf(
  jobNum: number,
  ad: Pick<Ad, "company" | "title">,
): Workspace {
  const directory = directoryOf(jobNum, ad);
  return {
    directory,
    branch: `${jobSearch.jobDirectory}/${directory}`,
    worktree: join(jobSearch.worktreeRoot, directory),
  };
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
