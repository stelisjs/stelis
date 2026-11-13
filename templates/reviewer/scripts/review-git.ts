import { execFile } from "node:child_process";
import { access, mkdir, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join } from "node:path";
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
  dir: string;
  mode: Mode;
  commit?: string;
  base?: string;
  head?: string;
  pr?: number;
  out: string;
  progress?: NodeJS.WritableStream;
}

interface PartDiff {
  patch: string;
  files: FileSummary[];
  trees: PartSnapshot["trees"];
}

export async function git(
  repo: string,
  args: string[],
  okCodes: number[] = [0],
  progress?: NodeJS.WritableStream,
): Promise<string> {
  try {
    const pending = run("git", ["-c", "core.quotePath=false", "-C", repo, ...args], {
      maxBuffer: 512 * 1024 * 1024,
    });
    if (progress) {
      pending.child.stderr?.pipe(progress, { end: false });
    }
    const { stdout } = await pending;
    return stdout;
  } catch (error) {
    const failed = error as {
      code?: number;
      stdout?: string;
      stderr?: string;
      message: string;
    };
    if (typeof failed.code === "number" && okCodes.includes(failed.code)) {
      return failed.stdout ?? "";
    }
    throw new Error(failed.stderr?.trim() || failed.message, { cause: error });
  }
}

async function gh(args: string[], progress?: NodeJS.WritableStream): Promise<string> {
  try {
    const pending = run("gh", args, { maxBuffer: 64 * 1024 * 1024 });
    if (progress) {
      pending.child.stderr?.pipe(progress, { end: false });
    }
    const { stdout } = await pending;
    return stdout;
  } catch (error) {
    const failed = error as {
      code?: number | string;
      stderr?: string;
      message: string;
    };
    if (failed.code === "ENOENT") {
      throw new Error("Reviews of GitHub repositories need the GitHub CLI `gh` on the PATH.", {
        cause: error,
      });
    }
    throw new Error(failed.stderr?.trim() || failed.message, { cause: error });
  }
}

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  );

export async function collectDiff(
  options: DiffOptions,
): Promise<{ parts: PartSnapshot[]; pullRequest?: PullRequest }> {
  const { progress } = options;
  if (!isAbsolute(options.dir)) {
    throw new Error(`The review directory must be absolute.`);
  }
  if (options.mode === "working") {
    await git(options.dir, ["rev-parse", "--git-dir"]);
    progress?.write(`Diffing the working tree of ${options.dir}\n`);
    return { parts: await writeParts(options, await workingParts(options.dir)) };
  }
  const clone = await cloneOf(options.repo, options.dir, progress);
  if (options.mode === "pr") {
    if (!options.pr) {
      throw new Error("A pull request review needs --pr.");
    }
    const { pullRequest, base, head } = await fetchPullRequest(
      options.repo,
      clone,
      options.pr,
      progress,
    );
    await checkout(clone, options.dir, head, progress);
    progress?.write(`Diffing ${short(base)}...${short(head)}\n`);
    return {
      parts: await writeParts(options, [["diff", await rangePart(clone, base, head)]]),
      pullRequest,
    };
  }
  if (options.mode === "commit") {
    if (!options.commit) {
      throw new Error("A commit review needs --commit.");
    }
    const commit = await resolve(clone, options.commit, progress);
    await checkout(clone, options.dir, commit, progress);
    const parent = await parentOf(clone, commit);
    progress?.write(`Diffing ${short(commit)} against its parent\n`);
    const diff = await diffPart(clone, [parent, commit], { deletions: parent, additions: commit });
    return { parts: await writeParts(options, [["diff", diff]]) };
  }
  if (!options.base || !options.head) {
    throw new Error("A range review needs --base and --head.");
  }
  const base = await resolve(clone, options.base, progress);
  const head = await resolve(clone, options.head, progress);
  await checkout(clone, options.dir, head, progress);
  progress?.write(`Diffing ${short(base)}...${short(head)}\n`);
  return { parts: await writeParts(options, [["diff", await rangePart(clone, base, head)]]) };
}

const short = (sha: string) => sha.slice(0, 12);

async function writeParts(
  { out, progress }: DiffOptions,
  diffs: [Part, PartDiff][],
): Promise<PartSnapshot[]> {
  await mkdir(out, { recursive: true });
  const parts: PartSnapshot[] = [];
  for (const [part, diff] of diffs) {
    const patchFile = join(out, `${part}.patch`);
    await writeFile(patchFile, diff.patch);
    progress?.write(`Wrote ${patchFile} (${diff.files.length} files)\n`);
    parts.push({ part, patchFile, files: diff.files, trees: diff.trees });
  }
  return parts;
}

async function cloneOf(
  repo: string,
  dir: string,
  progress?: NodeJS.WritableStream,
): Promise<string> {
  const clone = join(dirname(dir), ".repo");
  if (!(await exists(clone))) {
    await mkdir(dirname(clone), { recursive: true });
    progress?.write(`Cloning ${repo} into ${clone}\n`);
    await gh(["repo", "clone", repo, clone, "--", "--no-checkout", "--progress"], progress);
  }
  progress?.write(`Fetching ${repo}\n`);
  await git(clone, ["fetch", "--prune", "--progress", "origin"], [0], progress);
  return clone;
}

async function resolve(
  clone: string,
  ref: string,
  progress?: NodeJS.WritableStream,
): Promise<string> {
  for (const name of [`refs/remotes/origin/${ref}`, ref]) {
    const sha = await git(clone, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`], [0, 1]);
    if (sha.trim()) {
      return sha.trim();
    }
  }
  progress?.write(`Fetching ${ref}\n`);
  await git(clone, ["fetch", "--progress", "origin", ref], [0], progress);
  return (await git(clone, ["rev-parse", "--verify", "FETCH_HEAD^{commit}"])).trim();
}

async function checkout(
  clone: string,
  dir: string,
  commit: string,
  progress?: NodeJS.WritableStream,
): Promise<void> {
  progress?.write(`Checking out ${short(commit)} in ${dir}\n`);
  if (await exists(join(dir, ".git"))) {
    await git(dir, ["checkout", "--progress", "--detach", commit], [0], progress);
  } else {
    await git(clone, ["worktree", "add", "--detach", dir, commit], [0], progress);
  }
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

export async function pullRequestHead(repo: string, number: number): Promise<string> {
  const view = JSON.parse(
    await gh(["pr", "view", String(number), "--repo", repo, "--json", "headRefOid"]),
  ) as { headRefOid: string };
  return view.headRefOid;
}

async function fetchPullRequest(
  repo: string,
  clone: string,
  number: number,
  progress?: NodeJS.WritableStream,
): Promise<{ pullRequest: PullRequest; base: string; head: string }> {
  const fields = "number,title,body,url,author,baseRefName,headRefName,baseRefOid";
  progress?.write(`Reading pull request #${number}\n`);
  const view = JSON.parse(
    await gh(["pr", "view", String(number), "--repo", repo, "--json", fields]),
  ) as PullRequestView;
  const pulled = `refs/remotes/origin/pull/${number}`;
  progress?.write(`Fetching pull request #${number}\n`);
  await git(
    clone,
    ["fetch", "--progress", "origin", `+refs/pull/${number}/head:${pulled}`],
    [0],
    progress,
  );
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
    base: await resolve(clone, view.baseRefOid, progress),
    head: await resolve(clone, pulled, progress),
  };
}

async function workingParts(repo: string): Promise<[Part, PartDiff][]> {
  const head = await revision(repo, "HEAD");
  return [
    ["staged", await diffPart(repo, ["--cached"], { deletions: head, additions: "index" })],
    [
      "unstaged",
      await withUntracked(
        repo,
        await diffPart(repo, [], { deletions: "index", additions: "worktree" }),
      ),
    ],
  ];
}

async function rangePart(repo: string, base: string, head: string): Promise<PartDiff> {
  const trees = {
    deletions: (await git(repo, ["merge-base", base, head])).trim(),
    additions: head,
  };
  return diffPart(repo, [`${base}...${head}`], trees);
}

async function parentOf(repo: string, commit: string): Promise<string> {
  return revision(repo, `${commit}^`);
}

async function revision(repo: string, name: string): Promise<string> {
  const sha = await git(repo, ["rev-parse", "--verify", "--quiet", `${name}^{commit}`], [0, 1]);
  if (sha.trim()) {
    return sha.trim();
  }
  return (await git(repo, ["hash-object", "-t", "tree", "/dev/null"])).trim();
}

async function diffPart(
  repo: string,
  args: string[],
  trees: PartSnapshot["trees"],
): Promise<PartDiff> {
  const patch = await git(repo, ["diff", ...DIFF_FLAGS, ...args]);
  const files = summaries(
    await git(repo, ["diff", "-M", "--no-ext-diff", "--name-status", "-z", ...args]),
    await git(repo, ["diff", "-M", "--no-ext-diff", "--numstat", "-z", ...args]),
  );
  return { patch, files, trees };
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
  return { ...tracked, patch, files };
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
    if (path === "") {
      i += 2;
    }
    counts.push({
      additions: Number(added) || 0,
      deletions: Number(deleted) || 0,
      binary: added === "-" && deleted === "-",
    });
  }
  return counts;
}

const REFS_QUERY = `query($owner: String!, $name: String!) {
  repository(owner: $owner, name: $name) {
    refs(refPrefix: "refs/heads/", first: 100, orderBy: { field: TAG_COMMIT_DATE, direction: DESC }) {
      nodes { name }
    }
    defaultBranchRef {
      target { ... on Commit { history(first: 50) { nodes { oid messageHeadline } } } }
    }
    pullRequests(states: OPEN, first: 50, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { number title }
    }
  }
}`;

interface RefsResponse {
  data: {
    repository: {
      refs: { nodes: { name: string }[] };
      defaultBranchRef: {
        target: { history?: { nodes: { oid: string; messageHeadline: string }[] } };
      } | null;
      pullRequests: { nodes: { number: number; title: string }[] };
    };
  };
}

export async function listRefs(repo: string): Promise<RepoRefs> {
  const [owner = "", name = ""] = repo.split("/");
  const { repository } = (
    JSON.parse(
      await gh([
        "api",
        "graphql",
        "-f",
        `query=${REFS_QUERY}`,
        "-f",
        `owner=${owner}`,
        "-f",
        `name=${name}`,
      ]),
    ) as RefsResponse
  ).data;
  return {
    branches: repository.refs.nodes.map((ref) => ref.name),
    commits: (repository.defaultBranchRef?.target.history?.nodes ?? []).map((commit) => ({
      sha: commit.oid,
      subject: commit.messageHeadline,
    })),
    pulls: repository.pullRequests.nodes,
  };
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
      dir: { type: "string" },
      mode: { type: "string" },
      commit: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      pr: { type: "string" },
      out: { type: "string" },
    },
  });
  const [subcommand] = positionals;
  if (!values.repo) {
    throw new Error("Usage: review-git.ts diff|refs --repo <owner/name or path> …");
  }
  if (subcommand === "refs") {
    console.log(JSON.stringify(await listRefs(values.repo)));
    return;
  }
  if (subcommand !== "diff") {
    throw new Error(`Unknown subcommand "${subcommand}".`);
  }
  if (!values.dir) {
    throw new Error(
      "Usage: review-git.ts diff --repo <owner/name or path> --dir <absolute path> …",
    );
  }
  try {
    const result = await collectDiff({
      repo: values.repo,
      dir: values.dir,
      mode: (values.mode ?? "working") as Mode,
      commit: values.commit,
      base: values.base,
      head: values.head,
      pr: values.pr === undefined ? undefined : Number(values.pr),
      out: values.out ?? ".",
      progress: process.stderr,
    });
    await complete("success", result);
  } catch (error) {
    await complete("fail", {
      reason: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  }
}

if (argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
