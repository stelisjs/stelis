// The CLI half of code checkpoints: what the working tree looked like when a task
// was claimed, what it looks like when the task completes, and the multipart
// upload that hands both to the server. Never a reason for a command to fail —
// a claim is claimed and a completion is completed whatever happens here.
//
// Working-tree contents are streamed from disk, so the size of a changed tree is
// not the size of this process. Base-commit contents are buffered, since git hands
// them over whole; that bounds a checkpoint's memory by the files the task changed.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import type { CheckpointPhase } from "../checkpoints/checkpoint-store.js";
import {
  changedPaths,
  commitsSince,
  existsAtBase,
  headSha,
  insideWorkTree,
  readAtBase,
  repoRoot,
  statusOf,
  workingBlob,
  workTreeEntry,
  type CommitSummary,
  type FileStatus,
} from "./git-checkpoint.js";
import { CliError, request } from "./shared.js";

// Where the claim's `baseSha` and already-dirty files wait in the worked
// repository for the completion that needs them. Gitignored by the project
// templates.
const STASH_DIR = ".orchid";

// A task id is a path segment and a URL segment here.
const SAFE_TASK_ID = /^[A-Za-z0-9._-]+$/;

// Ceiling on a checkpoint's own requests. Bookkeeping runs after the work it
// records — at completion, after the task is already complete — so a server that
// accepts the connection and then stalls must not hold a finished command open.
const REQUEST_TIMEOUT_MS = 60_000;

// The claim-phase upload's own, much shorter, ceiling. It is the one checkpoint a
// human waits on — the task is already claimed, and neither the prompt nor
// whatever the claim runs in front of appears until it is done — so a slow or
// stalling server costs seconds and a warning rather than a minute of silence.
const CLAIM_UPLOAD_TIMEOUT_MS = 5_000;

// `--code-checkpoint` as commander hands it over: absent, `true` for the bare
// flag, or the string of a `--code-checkpoint=<value>`.
export type CheckpointFlag = string | boolean | undefined;

/**
 * Whether the command should checkpoint. An explicit flag wins; otherwise it is on
 * inside a git work tree and off outside. Asking for it outside a repository is a
 * mistake rather than a no-op — there would be nothing to collect.
 */
export async function checkpointingEnabled(
  flag: CheckpointFlag,
  cwd = process.cwd(),
): Promise<boolean> {
  const asked = parseFlag(flag);
  if (asked === false) return false;
  const inRepo = await insideWorkTree(cwd);
  if (asked === true && !inRepo) {
    throw new CliError(
      "--code-checkpoint needs a git repository, and this directory is not in one. " +
        "Run it in the checkout the task's work happens in.",
    );
  }
  return asked ?? inRepo;
}

function parseFlag(flag: CheckpointFlag): boolean | undefined {
  if (flag === undefined || typeof flag === "boolean") return flag;
  if (flag === "true" || flag === "false") return flag === "true";
  throw new CliError(
    `--code-checkpoint takes no value or =true/=false (got "${flag}"). ` +
      "Write `--code-checkpoint=false` to turn it off.",
  );
}

/**
 * Records the tree a task was claimed in: the commit it starts from, and the
 * contents of everything already changed against it, so a diff of the task's own
 * work does not include what was lying around before it.
 */
export async function checkpointClaim(
  baseUrl: string,
  taskId: string,
  cwd = process.cwd(),
): Promise<void> {
  await attempt(async () => {
    const root = await repoRoot(cwd);
    const baseSha = await headSha(root);
    // Nothing is committed yet, so there is no base for a diff to be against.
    if (baseSha === undefined) return;

    const paths = collectable(await changedPaths(root));
    const form = new FormData();
    const files: { path: string; status: FileStatus }[] = [];
    for (const path of paths) {
      const entry = await workTreeEntry(root, path);
      // What the base has decides the status; its contents are not uploaded, since
      // a claim's `before` side is what the worker actually found.
      const status = statusOf(entry, await existsAtBase(root, baseSha, path));
      if (status === undefined) continue;
      files.push({ path, status });
      if (entry !== "absent") {
        form.append(`before:${path}`, await workingBlob(root, path, entry), path);
      }
    }

    state(form, "claim", baseSha, files);
    await upload(baseUrl, taskId, form, CLAIM_UPLOAD_TIMEOUT_MS);
    // Written only once the claim state is safely recorded, so the stash cannot
    // outlive the checkpoint it points at.
    await writeStash(root, taskId, { baseSha, dirty: paths });
  });
}

// A completion's collected state, waiting for the completion itself to be
// accepted. Collected first so the tree is read as it was at completion time,
// uploaded after, so a rejected completion the caller corrects and sends again
// does not leave a checkpoint of a task that has not finished.
export interface PendingCheckpoint {
  upload(): Promise<void>;
}

/**
 * Reads what the task changed since it was claimed: the commits since `baseSha`,
 * the files they touched, and whatever is uncommitted. Returns nothing for a task
 * with no claim-phase checkpoint — a system task such as an ask, or one claimed
 * with checkpointing off, is not a checkpointing subject.
 */
export async function collectCompletion(
  phase: Exclude<CheckpointPhase, "claim">,
  baseUrl: string,
  taskId: string,
  cwd = process.cwd(),
): Promise<PendingCheckpoint | undefined> {
  return await attempt(async () => {
    const root = await repoRoot(cwd);
    const claim = await claimState(baseUrl, taskId, root);
    if (claim === undefined) return undefined;
    const { baseSha, dirty } = claim;

    const commits = await commitsSince(root, baseSha);
    const changed = collectable([
      ...new Set([...commits.flatMap((commit) => commit.files), ...(await changedPaths(root))]),
    ]);

    const alreadyDirty = new Set(dirty);
    const form = new FormData();
    const files: { path: string; status: FileStatus }[] = [];
    for (const path of changed) {
      const entry = await workTreeEntry(root, path);
      // A file already changed at claim has its `before` in the claim-phase
      // checkpoint; every other one gets the version it had at the base commit, so
      // each changed file ends up with a complete pair. The rest are only asked
      // whether the base has them at all.
      const base = alreadyDirty.has(path) ? undefined : await readAtBase(root, baseSha, path);
      const atBase = alreadyDirty.has(path)
        ? await existsAtBase(root, baseSha, path)
        : base !== undefined;

      const status = statusOf(entry, atBase);
      if (status === undefined) continue;
      files.push({ path, status });
      if (entry !== "absent") {
        form.append(`after:${path}`, await workingBlob(root, path, entry), path);
      }
      if (base !== undefined) form.append(`before:${path}`, new Blob([base]), path);
    }

    state(form, phase, baseSha, files, commits);
    return {
      async upload() {
        await attempt(() => upload(baseUrl, taskId, form));
      },
    };
  });
}

// The claim-phase facts a completion needs. The local stash is a cache: a session
// that lost it — a fresh checkout, a cleaned tree — recovers them from the
// checkpoint the server recorded.
async function claimState(
  baseUrl: string,
  taskId: string,
  root: string,
): Promise<{ baseSha: string; dirty: string[] } | undefined> {
  const stashed = await readStash(root, taskId);
  if (stashed !== undefined) return stashed;

  const recovered = await request<{ claim: { baseSha: string; files: { path: string }[] } | null }>(
    baseUrl,
    `/api/tasks/${encodeURIComponent(taskId)}/checkpoint`,
    { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) },
  );
  const claim = recovered?.claim;
  if (claim === undefined || claim === null) return undefined;
  return { baseSha: claim.baseSha, dirty: claim.files.map((file) => file.path) };
}

/**
 * The paths a checkpoint can carry, sorted, and a warning for any it cannot. The
 * stash below is written into the repository being worked, so it is no change of
 * the task's. A path with a quote or a newline in it cannot be named in a part
 * header — fetch escapes it, and the name would no longer be the path the `files`
 * field states — and a backslash is one the server refuses (`assertSafeRelativePath`),
 * mid-upload, which would cost every other file in the same request. Omitting file
 * contents in silence is the one outcome a checkpoint must not report as a success,
 * so each is dropped here with a warning instead.
 */
function collectable(paths: readonly string[]): string[] {
  const kept: string[] = [];
  for (const path of paths) {
    if (path === STASH_DIR || path.startsWith(`${STASH_DIR}/`)) continue;
    if (/["\r\n\\]/.test(path)) {
      console.error(
        `code checkpoint omits ${JSON.stringify(path)}: an upload cannot name that path.`,
      );
      continue;
    }
    kept.push(path);
  }
  return kept.sort();
}

interface Stash {
  baseSha: string;
  dirty: string[];
}

async function writeStash(root: string, taskId: string, stash: Stash): Promise<void> {
  const path = stashPath(root, taskId);
  // An id that is not a path segment is left to server-side recovery rather than
  // spelled into a filename.
  if (path === undefined) return;
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  // The directory ignores itself, so a session that runs `git add -A` cannot
  // commit this bookkeeping into the repository it is working on.
  await writeFile(join(dir, ".gitignore"), "*\n");
  await writeFile(path, JSON.stringify(stash));
}

async function readStash(root: string, taskId: string): Promise<Stash | undefined> {
  const path = stashPath(root, taskId);
  if (path === undefined) return undefined;
  // A stash that is not there, or that a process killed mid-write left half
  // written, both mean the same thing: ask the server instead.
  try {
    const parsed = JSON.parse(await readFile(path, "utf8")) as Partial<Stash>;
    if (typeof parsed.baseSha !== "string" || !Array.isArray(parsed.dirty)) return undefined;
    return { baseSha: parsed.baseSha, dirty: parsed.dirty };
  } catch {
    return undefined;
  }
}

function stashPath(root: string, taskId: string): string | undefined {
  if (!SAFE_TASK_ID.test(taskId)) return undefined;
  return join(root, STASH_DIR, `checkpoint-${taskId}.json`);
}

// The fields describing the checkpoint, beside the file parts carrying the bytes.
function state(
  form: FormData,
  phase: CheckpointPhase,
  baseSha: string,
  files: { path: string; status: FileStatus }[],
  commits?: CommitSummary[],
): void {
  form.append("phase", phase);
  form.append("baseSha", baseSha);
  form.append("files", JSON.stringify(files));
  if (commits !== undefined) form.append("commits", JSON.stringify(commits));
}

// The response says what the server stored and what it skipped as oversized or
// binary; the event carries the same, so there is nothing for a CLI to report.
//
// Nothing is filtered before sending: one huge file can push the upload past the
// server's request cap and cost the checkpoint (a warning, not a failed command).
async function upload(
  baseUrl: string,
  taskId: string,
  form: FormData,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<void> {
  await request(baseUrl, `/api/tasks/${encodeURIComponent(taskId)}/checkpoint`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(timeoutMs),
  });
}

/**
 * Runs a checkpoint step, turning any failure into a warning. A checkpoint is a
 * record of work, not part of it: a git that cannot answer or a server that
 * refuses the upload must not change what the command itself did.
 */
async function attempt<T>(step: () => Promise<T>): Promise<T | undefined> {
  try {
    return await step();
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    console.error(`code checkpoint skipped: ${reason}`);
    return undefined;
  }
}
