import { execFile } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { argv } from "node:process";
import { fileURLToPath } from "node:url";
import { parseArgs, promisify } from "node:util";
import type {
  FileSummary,
  Mode,
  Part,
  PartSnapshot,
  PullRequest,
  RepoRefs,
} from "../events/schema.ts";

const run = promisify(execFile);
const WHOLE_FILE_CONTEXT = "-U1000000";
const DIFF_FLAGS = [
  "--no-color",
  "--no-ext-diff",
  "-M",
  WHOLE_FILE_CONTEXT,
  "--src-prefix=a/",
  "--dst-prefix=b/",
];

export interface DiffOptions {
  repo: string;
  mode: Mode;
  commit?: string;
  base?: string;
  head?: string;
  pr?: number;
  out: string;
}

interface PartDiff {
  patch: string;
  files: FileSummary[];
}

export async function git(repo: string, args: string[], okCodes: number[] = [0]): Promise<string> {
  try {
    const { stdout } = await run("git", ["-c", "core.quotePath=false", "-C", repo, ...args], {
      maxBuffer: 512 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const failed = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
      message: string;
    };
    if (typeof failed.code === "number" && okCodes.includes(failed.code))
      return failed.stdout ?? "";
    throw new Error(failed.stderr?.trim() || failed.message, { cause: error });
  }
}

async function gh(repo: string, args: string[]): Promise<string> {
  try {
    const { stdout } = await run("gh", args, {
      cwd: repo,
      maxBuffer: 64 * 1024 * 1024,
    });
    return stdout;
  } catch (error) {
    const failed = error as {
      code?: number | string;
      stderr?: string;
      message: string;
    };
    if (failed.code === "ENOENT")
      throw new Error("Pull request reviews need the GitHub CLI `gh` on the PATH.", {
        cause: error,
      });
    throw new Error(failed.stderr?.trim() || failed.message, { cause: error });
  }
}

export async function collectDiff(
  options: DiffOptions,
): Promise<{ parts: PartSnapshot[]; pullRequest?: PullRequest }> {
  if (!isAbsolute(options.repo)) throw new Error(`The repository path must be absolute.`);
  await git(options.repo, ["rev-parse", "--git-dir"]);
  if (options.mode === "pr") {
    if (!options.pr) throw new Error("A pull request review needs --pr.");
    const { pullRequest, base } = await checkoutPullRequest(options.repo, options.pr);
    const parts = await writeParts(options.out, [
      ["diff", await diffPart(options.repo, [`${base}...HEAD`])],
    ]);
    return { parts, pullRequest };
  }
  return { parts: await writeParts(options.out, await partDiffs(options)) };
}

async function writeParts(out: string, diffs: [Part, PartDiff][]): Promise<PartSnapshot[]> {
  await mkdir(out, { recursive: true });
  const parts: PartSnapshot[] = [];
  for (const [part, diff] of diffs) {
    const patchFile = join(out, `${part}.patch`);
    await writeFile(patchFile, diff.patch);
    parts.push({ part, patchFile, files: diff.files });
  }
  return parts;
}

interface PullRequestView {
  number: number;
  title: string;
  body: string;
  url: string;
  author: { login: string };
  baseRefName: string;
  headRefName: string;
  baseRefOid: string;
}

async function checkoutPullRequest(
  repo: string,
  number: number,
): Promise<{ pullRequest: PullRequest; base: string }> {
  const fields = "number,title,body,url,author,baseRefName,headRefName,baseRefOid";
  const view = JSON.parse(
    await gh(repo, ["pr", "view", String(number), "--json", fields]),
  ) as PullRequestView;
  await gh(repo, ["pr", "checkout", String(number)]);
  const base = view.baseRefOid;
  const known = await git(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], [0, 1]);
  if (!known.trim()) await git(repo, ["fetch", "--no-tags", await remoteFor(repo, view.url), base]);
  return {
    pullRequest: {
      number: view.number,
      title: view.title,
      body: view.body,
      url: view.url,
      author: view.author.login,
      base: view.baseRefName,
      head: view.headRefName,
    },
    base,
  };
}

async function partDiffs(options: DiffOptions): Promise<[Part, PartDiff][]> {
  const { repo, mode } = options;
  if (mode === "working") {
    return [
      ["staged", await diffPart(repo, ["--cached"])],
      ["unstaged", await withUntracked(repo, await diffPart(repo, []))],
    ];
  }
  if (mode === "commit") {
    if (!options.commit) throw new Error("A commit review needs --commit.");
    const commit = (
      await git(repo, ["rev-parse", "--verify", `${options.commit}^{commit}`])
    ).trim();
    return [["diff", await diffPart(repo, [await parentOf(repo, commit), commit])]];
  }
  if (!options.base || !options.head) throw new Error("A range review needs --base and --head.");
  return [["diff", await diffPart(repo, [`${options.base}...${options.head}`])]];
}

async function remoteFor(repo: string, pullUrl: string): Promise<string> {
  const slug = /github\.com\/([^/]+\/[^/]+)\/pull\//.exec(pullUrl)?.[1];
  const remotes = (await git(repo, ["remote", "-v"])).split("\n").map((line) => line.split(/\s+/));
  const match = remotes.find(
    ([, url = ""]) =>
      slug && url.replace(/\.git$/, "").endsWith(slug) && /github\.com[:/]/.test(url),
  );
  return match?.[0] ?? "origin";
}

async function parentOf(repo: string, commit: string): Promise<string> {
  const parent = await git(repo, ["rev-parse", "--verify", "--quiet", `${commit}^`], [0, 1]);
  if (parent.trim()) return parent.trim();
  return (await git(repo, ["hash-object", "-t", "tree", "/dev/null"])).trim();
}

async function diffPart(repo: string, args: string[]): Promise<PartDiff> {
  const patch = await git(repo, ["diff", ...DIFF_FLAGS, ...args]);
  const files = summaries(
    await git(repo, ["diff", "-M", "--no-ext-diff", "--name-status", "-z", ...args]),
    await git(repo, ["diff", "-M", "--no-ext-diff", "--numstat", "-z", ...args]),
  );
  return { patch, files };
}

async function withUntracked(repo: string, tracked: PartDiff): Promise<PartDiff> {
  const untracked = (await git(repo, ["ls-files", "--others", "--exclude-standard", "-z"])).split(
    "\0",
  );
  let patch = tracked.patch;
  const files = [...tracked.files];
  for (const path of untracked.filter(Boolean)) {
    const noIndex = ["diff", "--no-index", ...DIFF_FLAGS, "--", "/dev/null", path];
    patch += await git(repo, noIndex, [0, 1]);
    const [counts] = numstat(
      await git(repo, ["diff", "--no-index", "--numstat", "-z", "--", "/dev/null", path], [0, 1]),
    );
    files.push(summary("added", path, undefined, counts));
  }
  return { patch, files };
}

type Counts = { additions: number; deletions: number; binary: boolean };

function summaries(nameStatus: string, numstatOutput: string): FileSummary[] {
  const fields = nameStatus.split("\0");
  const counts = numstat(numstatOutput);
  const files: FileSummary[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const code = fields[i++]!;
    const renamed = code.startsWith("R") || code.startsWith("C");
    const previousPath = renamed ? fields[i++] : undefined;
    const path = fields[i++]!;
    const status = code.startsWith("A")
      ? "added"
      : code.startsWith("D")
        ? "deleted"
        : renamed
          ? "renamed"
          : "modified";
    files.push(summary(status, path, previousPath, counts[files.length]));
  }
  return files;
}

function summary(
  status: FileSummary["status"],
  path: string,
  previousPath: string | undefined,
  counts: Counts | undefined,
): FileSummary {
  return {
    path,
    ...(previousPath === undefined ? {} : { previousPath }),
    status: counts?.binary ? "binary" : status,
    additions: counts?.additions ?? 0,
    deletions: counts?.deletions ?? 0,
  };
}

function numstat(output: string): Counts[] {
  const fields = output.split("\0");
  const counts: Counts[] = [];
  for (let i = 0; i < fields.length - 1;) {
    const [added = "", deleted = "", path = ""] = fields[i++]!.split("\t");
    if (path === "") i += 2;
    counts.push({
      additions: Number(added) || 0,
      deletions: Number(deleted) || 0,
      binary: added === "-" && deleted === "-",
    });
  }
  return counts;
}

export async function listRefs(repo: string): Promise<RepoRefs> {
  if (!isAbsolute(repo)) throw new Error(`The repository path must be absolute.`);
  const branches = (
    await git(repo, [
      "for-each-ref",
      "--sort=-committerdate",
      "--format=%(refname:short)",
      "refs/heads",
      "refs/remotes",
    ])
  )
    .split("\n")
    .filter((name) => name && !name.endsWith("/HEAD"));
  const log = await git(repo, ["log", "-n", "50", "--format=%H%x00%s", "HEAD"], [0, 128]);
  const commits = log
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const [sha = "", subject = ""] = line.split("\0");
      return { sha, subject };
    });
  return { branches, commits, pulls: await openPulls(repo) };
}

async function openPulls(repo: string): Promise<RepoRefs["pulls"]> {
  try {
    const listed = await gh(repo, ["pr", "list", "--limit", "50", "--json", "number,title"]);
    return JSON.parse(listed) as RepoRefs["pulls"];
  } catch {
    return [];
  }
}

async function complete(kind: "success" | "fail", data: Record<string, unknown>): Promise<void> {
  const runId = process.env["STELIS_RUN_ID"];
  if (!runId) {
    console.log(JSON.stringify(data, null, 2));
    return;
  }
  await run("stelis", [kind, "--run", runId, "--data", JSON.stringify(data)]);
}

async function main(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      repo: { type: "string" },
      mode: { type: "string" },
      commit: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      pr: { type: "string" },
      out: { type: "string" },
    },
  });
  const [subcommand] = positionals;
  if (!values.repo) throw new Error("Usage: review-git.ts diff|refs --repo <absolute path> …");
  if (subcommand === "refs") {
    console.log(JSON.stringify(await listRefs(values.repo)));
    return;
  }
  if (subcommand !== "diff") throw new Error(`Unknown subcommand "${subcommand}".`);
  try {
    const result = await collectDiff({
      repo: values.repo,
      mode: (values.mode ?? "working") as Mode,
      commit: values.commit,
      base: values.base,
      head: values.head,
      pr: values.pr === undefined ? undefined : Number(values.pr),
      out: values.out ?? ".",
    });
    await complete("success", result);
  } catch (error) {
    await complete("fail", {
      reason: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  }
}

if (argv[1] === fileURLToPath(import.meta.url)) await main();
