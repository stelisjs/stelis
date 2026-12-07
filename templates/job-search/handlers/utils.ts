import { existsSync } from "node:fs";
import { join } from "node:path";
import type { HandlerContext } from "stelisjs";
import { jobSearch } from "../job-search.config.ts";
import { jobStream, type Workspace } from "../events/schema.ts";
import { jobProjection, type Ad } from "../projections/job.ts";
import type { Job } from "../projections/jobSearch.ts";

type Reads = Pick<HandlerContext, "getState">;

const readState = ({ getState }: Reads, jobNum: number) =>
  getState(jobProjection, { streamId: jobStream(jobNum) });

export async function readAd(ctx: Reads, jobNum: number): Promise<Ad> {
  const state = await readState(ctx, jobNum);
  if (state.ad === undefined) {
    throw new Error(`There is no job ad #${jobNum}.`);
  }
  return state.ad;
}

export async function readJob(
  ctx: Reads,
  jobNum: number,
): Promise<Job | undefined> {
  const state = await readState(ctx, jobNum);
  return state.job;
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
