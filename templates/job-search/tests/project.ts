import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobSearch } from "../job-search.config.ts";

Object.assign(process.env, {
  GIT_AUTHOR_NAME: "Job search",
  GIT_AUTHOR_EMAIL: "job-search@example.com",
  GIT_COMMITTER_NAME: "Job search",
  GIT_COMMITTER_EMAIL: "job-search@example.com",
});

const git = (target: string, ...args: string[]) =>
  execFileSync("git", ["-C", target, ...args]);

export function emptyRepository(): string {
  const target = join(
    mkdtempSync(join(realpathSync(tmpdir()), "job-search-")),
    "job-search",
  );
  mkdirSync(target, { recursive: true });
  git(target, "init", "--quiet", "--initial-branch=main");
  return target;
}

export function targetRepository(): string {
  const target = emptyRepository();
  writeFileSync(join(target, "cv.typ"), "= Ana Horvat\n");
  writeFileSync(join(target, "about.md"), "# Ana Horvat\n");
  git(target, "add", "-A");
  git(target, "commit", "--quiet", "-m", "Start");
  return target;
}

export function testProject(
  target = targetRepository(),
): Pick<JobSearch, "target" | "mainBranch" | "worktreeRoot"> {
  return {
    target,
    mainBranch: "main",
    worktreeRoot: `${target}.job-search-worktrees`,
  };
}
