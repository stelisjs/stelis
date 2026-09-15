// What the checkout a command runs in says about the work it is likely to take:
// the repository the `origin` remote names, and the branch that is checked out.

import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

// Task input fields inferred from git. Each is absent when git cannot say:
// outside a repository, with no `origin`, on a detached HEAD.
export interface GitContext {
  owner?: string;
  repo?: string;
  branch?: string;
}

export async function inferGitContext(cwd = process.cwd()): Promise<GitContext> {
  const [remote, branch] = await Promise.all([
    git(["remote", "get-url", "origin"], cwd),
    git(["rev-parse", "--abbrev-ref", "HEAD"], cwd),
  ]);
  return {
    ...parseRemote(remote),
    // A detached HEAD reports the literal "HEAD" and is on no branch.
    ...(branch === undefined || branch === "HEAD" ? {} : { branch }),
  };
}

/**
 * The owner and repository a remote URL names, in either spelling git accepts:
 * `git@host:owner/repo.git` and `https://host/owner/repo`. A remote with no host,
 * a path to another checkout however it is spelled, names no owner, so nothing is
 * inferred from it.
 */
export function parseRemote(url: string | undefined): { owner: string; repo: string } | undefined {
  if (url === undefined) return undefined;
  const trimmed = url
    .trim()
    .replace(/\.git\/*$/, "")
    .replace(/\/+$/, "");

  let path: string;
  if (trimmed.includes("://")) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.hostname === "") return undefined;
      path = parsed.pathname;
    } catch {
      return undefined;
    }
  } else {
    const colon = trimmed.indexOf(":");
    // A one-character host is a Windows drive letter, so `C:/dev/web` is a path to
    // a sibling checkout rather than a repository named `dev/web`.
    if (colon <= 1) return undefined;
    path = trimmed.slice(colon + 1);
  }

  const segments = path.split("/").filter(Boolean);
  if (segments.length < 2) return undefined;
  return { owner: segments[segments.length - 2], repo: segments[segments.length - 1] };
}

// A git command that fails means the fact is simply not available here, which is
// not a failure the caller has to hear about.
async function git(args: string[], cwd: string): Promise<string | undefined> {
  try {
    const { stdout } = await run("git", args, { cwd, encoding: "utf8" });
    return stdout.trim() || undefined;
  } catch {
    return undefined;
  }
}
