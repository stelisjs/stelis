import { homedir } from "node:os";
import { join, resolve } from "node:path";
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

function dataDirectory(): string {
  const home = homedir();
  switch (process.platform) {
    case "darwin":
      return join(home, "Library", "Application Support");
    case "win32":
      return process.env.LOCALAPPDATA ?? join(home, "AppData", "Local");
    default:
      return process.env.XDG_DATA_HOME || join(home, ".local", "share");
  }
}

function targetOf(path: string | undefined): string {
  const root = startRepository(
    path
      ? resolve(path)
      : join(dataDirectory(), "stelis-job-search", "job-search"),
    mainBranch,
  );
  if (!hasCommit(root, mainBranch)) {
    throw new Error(`${root} has commits but no ${mainBranch} branch.`);
  }
  return root;
}

const target = targetOf(process.env.JOB_SEARCH_TARGET);

export const jobSearch: JobSearch = {
  target,
  mainBranch,
  worktreeRoot: `${target}.job-search-worktrees`,
  cv: "cv.typ",
  about: "about.md",
  jobDirectory: "jobs",
  schedule: "0 8 * * *",
};
