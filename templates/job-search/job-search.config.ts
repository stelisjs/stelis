import { resolve } from "node:path";
import { defineBots } from "./bots/bots.ts";
import { hasCommit, startRepository } from "./git/git.ts";

export interface JobSearch {
  target: string;
  mainBranch: string;
  worktreeRoot: string;
  cv: string;
  about: string;
  jobDirectory: string;
  schedule: string;
}

const mainBranch = "main";

function targetOf(path: string | undefined): string {
  if (!path) {
    throw new Error(
      "Set JOB_SEARCH_TARGET to the git repository of your job search.",
    );
  }
  const root = startRepository(resolve(path), mainBranch);
  if (!hasCommit(root, mainBranch)) {
    throw new Error(`${root} has commits but no ${mainBranch} branch.`);
  }
  return root;
}

const target = targetOf(process.env.JOB_SEARCH_TARGET);

export const bots = defineBots({ target });

export const jobSearch: JobSearch = {
  target,
  mainBranch,
  worktreeRoot: `${target}.job-search-worktrees`,
  cv: "cv.typ",
  about: "about.md",
  jobDirectory: "jobs",
  schedule: "0 8 * * *",
};
