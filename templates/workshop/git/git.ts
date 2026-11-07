import { execFile, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export class GitError extends Error {
  constructor(args: readonly string[], output: string) {
    super(`git ${args.join(" ")} failed${output ? `:\n${output}` : "."}`);
    this.name = "GitError";
  }
}

export async function git(cwd: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run("git", ["-c", "core.quotePath=false", "-C", cwd, ...args]);
    return stdout;
  } catch (error) {
    const failed = error as { stdout?: string; stderr?: string; message: string };
    const output = [failed.stdout, failed.stderr].filter(Boolean).join("\n").trim();
    throw new GitError(args, output || failed.message);
  }
}

export function repositoryRoot(path: string): string {
  try {
    return execFileSync("git", ["-C", path, "rev-parse", "--show-toplevel"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error(`${path} is not a git repository.`);
  }
}

export function checkedOutBranch(path: string): string {
  return execFileSync("git", ["-C", path, "symbolic-ref", "--short", "HEAD"], {
    encoding: "utf8",
  }).trim();
}

export const revParse = async (cwd: string, ref: string) =>
  (await git(cwd, ["rev-parse", "--verify", `${ref}^{commit}`])).trim();

async function succeeds(cwd: string, args: string[]): Promise<boolean> {
  try {
    await git(cwd, args);
    return true;
  } catch {
    return false;
  }
}

const branchExists = (cwd: string, branch: string) =>
  succeeds(cwd, ["show-ref", "--verify", "--quiet", `refs/heads/${branch}`]);

export const isAncestor = (cwd: string, ancestor: string, ref: string) =>
  succeeds(cwd, ["merge-base", "--is-ancestor", ancestor, ref]);

export const isClean = async (cwd: string) =>
  (await git(cwd, ["status", "--porcelain"])).trim() === "";

export const WIP = "wip";

export async function commitWip(cwd: string): Promise<string> {
  await git(cwd, ["add", "-A"]);
  await git(cwd, ["commit", "--no-verify", "--quiet", "-m", WIP]);
  return await revParse(cwd, "HEAD");
}

export async function stageSince(cwd: string, base: string): Promise<void> {
  await git(cwd, ["reset", "--soft", base]);
  await git(cwd, ["add", "-A"]);
}

export const wipCommits = async (cwd: string, base: string) =>
  (await git(cwd, ["log", "--format=%s", `${base}..HEAD`]))
    .split("\n")
    .filter((subject) => subject === WIP).length;

export async function mergeBranch(checkout: string, into: string, branch: string): Promise<string> {
  const current = (await git(checkout, ["symbolic-ref", "--short", "HEAD"])).trim();
  if (current !== into)
    throw new Error(
      `${checkout} has ${current} checked out, so ${branch} cannot merge into ${into}.`,
    );
  if (await isAncestor(checkout, branch, into)) return await revParse(checkout, into);
  try {
    await git(checkout, ["merge", "--no-edit", branch]);
  } catch (error) {
    await git(checkout, ["merge", "--abort"]).catch(() => {});
    throw error;
  }
  return await revParse(checkout, "HEAD");
}

async function upstreamOf(cwd: string, branch: string): Promise<string | undefined> {
  try {
    return (await git(cwd, ["rev-parse", "--abbrev-ref", `${branch}@{upstream}`])).trim();
  } catch {
    return undefined;
  }
}

export async function rebaseTarget(cwd: string, branch: string): Promise<string> {
  const upstream = await upstreamOf(cwd, branch);
  return upstream && (await isAncestor(cwd, branch, upstream)) ? upstream : branch;
}

export async function rebaseInProgress(cwd: string): Promise<boolean> {
  for (const dir of ["rebase-merge", "rebase-apply"])
    if (existsSync(resolve(cwd, (await git(cwd, ["rev-parse", "--git-path", dir])).trim())))
      return true;
  return false;
}

export async function addWorktree(
  target: string,
  path: string,
  branch: string,
  from: string,
): Promise<void> {
  if (existsSync(path)) {
    const current = (await git(path, ["symbolic-ref", "--short", "HEAD"])).trim();
    if (current !== branch) throw new Error(`${path} already holds ${current}, not ${branch}.`);
    return;
  }
  await git(
    target,
    (await branchExists(target, branch))
      ? ["worktree", "add", path, branch]
      : ["worktree", "add", "-b", branch, path, from],
  );
}

export async function removeWorktree(target: string, path: string): Promise<void> {
  if (existsSync(path)) await git(target, ["worktree", "remove", "--force", path]);
  await git(target, ["worktree", "prune"]);
}

export async function deleteBranch(target: string, branch: string): Promise<void> {
  if (await branchExists(target, branch)) await git(target, ["branch", "-D", branch]);
}

export async function worktrees(target: string): Promise<string[]> {
  const out = await git(target, ["worktree", "list", "--porcelain"]);
  return out
    .split("\n")
    .filter((line) => line.startsWith("worktree "))
    .map((line) => line.slice("worktree ".length))
    .filter((path) => existsSync(path));
}

export interface Commit {
  sha: string;
  subject: string;
  at: string;
}

export async function log(cwd: string, ref: string, count: number): Promise<Commit[]> {
  const out = await git(cwd, ["log", `-n${count}`, "--format=%H%x1f%s%x1f%aI", ref]);
  return out
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", subject = "", at = ""] = line.split("\x1f");
      return { sha, subject, at };
    });
}
