import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run(
      "git",
      ["-c", "core.quotePath=false", "-C", cwd, ...args],
      { maxBuffer: 64 * 1024 * 1024 },
    );
    return stdout;
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string };
    const output = [failed.stdout, failed.stderr]
      .filter(Boolean)
      .join("\n")
      .trim();
    throw new Error(
      `git ${args.join(" ")} failed${output ? `:\n${output}` : "."}`,
    );
  }
}

async function succeeds(cwd: string, args: string[]): Promise<boolean> {
  try {
    await git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

const gitSync = (cwd: string, args: string[], input = "") =>
  execFileSync("git", ["-C", cwd, ...args], {
    encoding: "utf8",
    input,
    stdio: ["pipe", "pipe", "pipe"],
  }).trim();

export function repositoryRoot(path: string): string {
  try {
    return gitSync(path, ["rev-parse", "--show-toplevel"]);
  } catch {
    throw new Error(`${path} is not a git repository.`);
  }
}

export function hasCommit(cwd: string, ref: string): boolean {
  try {
    gitSync(cwd, ["rev-parse", "--verify", `${ref}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export function startRepository(path: string, branch: string): string {
  try {
    repositoryRoot(path);
  } catch {
    mkdirSync(path, { recursive: true });
    gitSync(path, ["init", "--quiet", `--initial-branch=${branch}`]);
  }
  const root = repositoryRoot(path);
  if (gitSync(root, ["rev-list", "-n", "1", "--all"]) === "") {
    const tree = gitSync(root, ["mktree"]);
    const commit = gitSync(root, ["commit-tree", tree], "Start the job search");
    gitSync(root, ["update-ref", `refs/heads/${branch}`, commit]);
    gitSync(root, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
  }
  return root;
}

export const checkedOutBranch = async (cwd: string) =>
  (await git(cwd, ["symbolic-ref", "--short", "HEAD"])).trim();

export const revParse = async (cwd: string, ref: string) =>
  (await git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`])).trim();

export const isAncestor = (cwd: string, ancestor: string, ref: string) =>
  succeeds(cwd, ["merge-base", "--is-ancestor", ancestor, ref]);

export const isClean = async (cwd: string) =>
  (await git(cwd, ["status", "--porcelain"])).trim() === "";

export async function rebaseInProgress(cwd: string): Promise<boolean> {
  for (const state of ["rebase-merge", "rebase-apply"]) {
    const path = (await git(cwd, ["rev-parse", "--git-path", state])).trim();
    if (existsSync(resolve(cwd, path))) {
      return true;
    }
  }
  return false;
}

const branchExists = (cwd: string, branch: string) =>
  succeeds(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);

export async function addWorktree(
  target: string,
  path: string,
  branch: string,
  from: string,
): Promise<void> {
  if (existsSync(path)) {
    throw new Error(`${path} already exists.`);
  }
  if (await branchExists(target, branch)) {
    await git(target, ["worktree", "add", path, branch]);
  } else if (
    await succeeds(target, ["rev-parse", "--verify", `${from}^{commit}`])
  ) {
    await git(target, ["worktree", "add", "-b", branch, path, from]);
  } else {
    await git(target, ["worktree", "add", "--orphan", "-b", branch, path]);
  }
}

export async function removeWorktree(
  target: string,
  path: string,
): Promise<void> {
  if (existsSync(path)) {
    await git(target, ["worktree", "remove", "--force", path]);
  }
  await git(target, ["worktree", "prune"]);
}

export async function deleteBranch(
  target: string,
  branch: string,
): Promise<void> {
  if (await branchExists(target, branch)) {
    await git(target, ["branch", "-D", branch]);
  }
}

async function diffFiles(
  cwd: string,
  revisions: string[],
): Promise<{ path: string; patch: string }[]> {
  const diff = await git(cwd, [
    "diff",
    "--no-color",
    "--no-ext-diff",
    ...revisions,
  ]);
  return diff
    .split(/^(?=diff --git )/m)
    .filter((chunk) => chunk.startsWith("diff --git "))
    .map((chunk) => {
      const path =
        /^\+\+\+ b\/(.+)$/m.exec(chunk)?.[1] ??
        /^--- a\/(.+)$/m.exec(chunk)?.[1] ??
        /^diff --git a\/.+ b\/(.+)$/m.exec(chunk)?.[1] ??
        "";
      const hunks = chunk.indexOf("\n@@");
      return {
        path,
        patch: hunks < 0 ? "" : chunk.slice(hunks + 1).trimEnd(),
      };
    });
}

export async function changedFiles(cwd: string, base: string) {
  if (!existsSync(cwd)) {
    throw new Error(`${cwd} does not exist.`);
  }
  const from = (await git(cwd, ["merge-base", "HEAD", base])).trim();
  return diffFiles(cwd, [from]);
}

export const filesBetween = (cwd: string, from: string, to: string) =>
  diffFiles(cwd, [from, to]);
