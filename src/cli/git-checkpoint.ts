// What git can tell a checkpoint: the commit a session started from, the files
// that differ from it, the commits made since, and the contents on either side.

import { execFile } from "node:child_process";
import { openAsBlob } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

// git output is buffered whole, so the ceiling has to clear the largest thing
// asked of it: one file's contents at the base commit. Above the server's default
// per-file cap, which is what decides whether contents are worth storing. Output
// past it fails the call rather than truncating.
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024;

// How a file differs from the base commit. The server stores the token as given.
export type FileStatus = "modified" | "added" | "deleted";

// A commit a task made, as the checkpoint event carries it.
export interface CommitSummary {
  sha: string;
  message: string;
  files: string[];
}

// Whether checkpointing has anything to collect here. Total on purpose: no
// repository and no git at all both mean the same thing to a caller.
export async function insideWorkTree(cwd: string): Promise<boolean> {
  try {
    return (await git(["rev-parse", "--is-inside-work-tree"], cwd)).toString("utf8").trim() === "true";
  } catch {
    return false;
  }
}

// The repository root, so every path a checkpoint carries is relative to the
// same place whichever directory the command was run in.
export async function repoRoot(cwd: string): Promise<string> {
  return (await git(["rev-parse", "--show-toplevel"], cwd)).toString("utf8").trim();
}

// The commit a claim starts from, or undefined in a repository with no commit
// yet — where there is no base to diff against.
export async function headSha(cwd: string): Promise<string | undefined> {
  const head = await tryGit(["rev-parse", "HEAD"], cwd);
  return head?.toString("utf8").trim();
}

/**
 * Every path that differs from the index or HEAD right now — staged, unstaged and
 * untracked alike. `--no-renames` splits a rename into the delete and the add it
 * is, and `-uall` names the files in a new directory rather than the directory,
 * so each entry is one path and needs no further parsing.
 */
export async function changedPaths(cwd: string): Promise<string[]> {
  const out = await git(["status", "--porcelain", "-z", "-uall", "--no-renames"], cwd);
  return out
    .toString("utf8")
    .split("\0")
    .filter((entry) => entry !== "")
    // `XY <path>`: the two status letters and the space are the worker's own
    // business here, since status comes from what exists at the base commit.
    .map((entry) => entry.slice(3));
}

// Record and field separators: a commit message is arbitrary text, so the format
// cannot be parsed on newlines.
const RECORD = "\x1e";
const FIELD = "\x1f";

/**
 * The commits made since `baseSha`, oldest first. `--no-renames` keeps a renamed
 * file's old and new path both listed, so nothing a commit touched is missing, and
 * `-z` is what stops git from C-quoting a path that is not plain ASCII.
 */
export async function commitsSince(cwd: string, baseSha: string): Promise<CommitSummary[]> {
  const out = await git(
    [
      "log",
      "-z",
      "--reverse",
      "--no-renames",
      "--name-only",
      `--format=${RECORD}%H${FIELD}%B${FIELD}`,
      `${baseSha}..HEAD`,
    ],
    cwd,
  );

  const commits: CommitSummary[] = [];
  for (const record of out.toString("utf8").split(RECORD)) {
    if (record.trim() === "") continue;
    const [sha = "", message = "", names = ""] = record.split(FIELD);
    commits.push({
      sha: sha.trim(),
      message: message.trim(),
      // Under `-z` the format's own output is NUL-terminated too, and one newline
      // separates it from the NUL-separated names that follow.
      files: names
        .replace(/^\0\n?/, "")
        .split("\0")
        .filter((name) => name !== ""),
    });
  }
  return commits;
}

// Whether a changed path is still a file in the working tree; absent means the
// task deleted it. Existence rather than contents, so nothing is read for the sake
// of finding out.
export async function existsInWorkTree(root: string, path: string): Promise<boolean> {
  try {
    return (await stat(join(root, path))).isFile();
  } catch (err) {
    const { code } = err as NodeJS.ErrnoException;
    if (code === "ENOENT" || code === "ENOTDIR") return false;
    throw err;
  }
}

// A working-tree file as an upload part. Backed by the file rather than by a
// buffer, so the changed tree is streamed from disk instead of held in memory.
export function workingBlob(root: string, path: string): Promise<Blob> {
  return openAsBlob(join(root, path));
}

// A file's contents at the base commit, or undefined when it did not exist there.
// `cat-file blob` rather than `git show`, which would answer for a directory with
// a tree listing that reads like file contents.
export async function readAtBase(
  cwd: string,
  baseSha: string,
  path: string,
): Promise<Buffer | undefined> {
  return await tryGit(["cat-file", "blob", `${baseSha}:${path}`], cwd);
}

// Whether the base commit has the file, for the paths whose base contents are not
// wanted: `-e` writes nothing, so asking costs nothing however large the blob is.
export async function existsAtBase(cwd: string, baseSha: string, path: string): Promise<boolean> {
  return (await tryGit(["cat-file", "-e", `${baseSha}:${path}`], cwd)) !== undefined;
}

// How a file changed, from which sides it exists on. Undefined means neither — a
// path some commit touched and later took away again, which has nothing to show.
export function statusOf(inWorkTree: boolean, atBase: boolean): FileStatus | undefined {
  if (!inWorkTree) return atBase ? "deleted" : undefined;
  return atBase ? "modified" : "added";
}

async function git(args: string[], cwd: string): Promise<Buffer> {
  const { stdout } = await run("git", args, {
    cwd,
    encoding: "buffer",
    maxBuffer: MAX_OUTPUT_BYTES,
  });
  return stdout;
}

/**
 * For the questions git answers by failing: no HEAD yet, no such path at a commit.
 * Only git's own refusal — a numeric exit code — is such an answer. A call that
 * could not run at all, or whose output ran past `MAX_OUTPUT_BYTES`, throws: read
 * as "absent" it would make a modified file look added and ship no `before` side.
 */
async function tryGit(args: string[], cwd: string): Promise<Buffer | undefined> {
  try {
    return await git(args, cwd);
  } catch (err) {
    if (typeof (err as NodeJS.ErrnoException).code === "number") return undefined;
    throw err;
  }
}
