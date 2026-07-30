// Where a checkpoint's file contents live on disk and how they are addressed:
// the `.changes/<task>/<phase>/<side>/<path>` layout, the path hardening every
// write and read goes through, and the refs the event carries in place of
// contents.

import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { HttpError } from "../utils/errors.js";

// Directory under the orchid project root (where `config.ts` lives) holding
// every task's captured contents. Gitignored by the project templates.
export const CHANGES_DIR = ".changes";

// URL prefix the same directory is served under.
export const CHANGES_ROUTE = "/changes";

export type CheckpointSide = "before" | "after";

export function isCheckpointSide(value: string): value is CheckpointSide {
  return value === "before" || value === "after";
}

// The points in a task's life a checkpoint is taken at. Declared here because
// the phase is a path segment before it is anything else.
export const CHECKPOINT_PHASES = ["claim", "success", "fail"] as const;

export type CheckpointPhase = (typeof CHECKPOINT_PHASES)[number];

export function isCheckpointPhase(value: string): value is CheckpointPhase {
  return (CHECKPOINT_PHASES as readonly string[]).includes(value);
}

/**
 * Reads and writes captured file contents under
 * `<root>/.changes/<task>/<phase>/<side>/<path>`. Every path that reaches the
 * filesystem passes {@link assertSafeRelativePath} first, so a traversal attempt
 * is a 400 rather than a write outside the directory.
 */
export class CheckpointStore {
  readonly #changes: string;

  constructor(projectRoot: string) {
    this.#changes = resolve(projectRoot, CHANGES_DIR);
  }

  // Absolute path of a stored file, or undefined when the arguments escape
  // `.changes/`. Callers that face a client use `assertSafeRelativePath` first
  // for the explanatory 400; this is the last line of defence.
  #locate(
    taskId: string,
    phase: CheckpointPhase,
    side: CheckpointSide,
    path: string,
  ): string | undefined {
    const full = resolve(this.#changes, taskId, phase, side, path);
    return full.startsWith(this.#changes + sep) ? full : undefined;
  }

  async write(
    taskId: string,
    phase: CheckpointPhase,
    side: CheckpointSide,
    path: string,
    contents: Buffer,
  ): Promise<void> {
    assertSafeRelativePath(path);
    assertSafeSegment(taskId, "task id");
    const full = this.#locate(taskId, phase, side, path)!;
    await mkdir(dirname(full), { recursive: true });
    await writeFile(full, contents);
  }

  // The stored contents, or undefined when nothing is stored there.
  async read(
    taskId: string,
    phase: CheckpointPhase,
    side: CheckpointSide,
    path: string,
  ): Promise<Buffer | undefined> {
    assertSafeRelativePath(path);
    assertSafeSegment(taskId, "task id");
    const full = this.#locate(taskId, phase, side, path);
    if (full === undefined) return undefined;
    try {
      return await readFile(full);
    } catch (err) {
      // EISDIR and ENOTDIR mean the path names a directory or reaches through a
      // file: nothing is stored there either.
      const { code } = err as NodeJS.ErrnoException;
      if (code === "ENOENT" || code === "EISDIR" || code === "ENOTDIR") return undefined;
      throw err;
    }
  }
}

// The URL a checkpoint event carries in place of a file's contents. The phase
// scopes the ref to the checkpoint that recorded it, so a later checkpoint of
// the same file cannot change what an earlier event points at. Segments are
// encoded so a path with spaces or `#` still addresses the file it names.
export function checkpointRef(
  taskId: string,
  phase: CheckpointPhase,
  side: CheckpointSide,
  path: string,
): string {
  const encoded = path.split("/").map(encodeURIComponent).join("/");
  return `${CHANGES_ROUTE}/${encodeURIComponent(taskId)}/${phase}/${side}/${encoded}`;
}

/**
 * Rejects anything that would not stay inside `.changes/`: absolute paths,
 * Windows drive and UNC prefixes, `.`/`..`/empty segments, and NUL bytes.
 */
export function assertSafeRelativePath(path: string): void {
  const invalid = (why: string) =>
    new HttpError(400, "invalid_path", `File path "${path}" ${why}.`);

  if (path === "") throw invalid("is empty");
  if (path.includes("\0")) throw invalid("contains a NUL byte");
  // Backslash is a legal filename character on POSIX but a separator elsewhere;
  // a repo-relative path never needs one, so refusing it keeps the check total.
  if (path.includes("\\")) throw invalid("contains a backslash");
  if (path.startsWith("/") || /^[a-zA-Z]:/.test(path)) throw invalid("is absolute");
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") {
      throw invalid(`has an empty, "." or ".." segment`);
    }
  }
}

// A single path component supplied by a client (the task id in a URL).
export function assertSafeSegment(value: string, what: string): void {
  if (value === "" || value.includes("/") || value.includes("\\") || value.includes("\0")) {
    throw new HttpError(400, "invalid_path", `Invalid ${what} "${value}".`);
  }
  assertSafeRelativePath(value);
}

const CONTENT_TYPES: Record<string, string> = {
  css: "text/css",
  csv: "text/csv",
  json: "application/json",
  md: "text/markdown",
  txt: "text/plain",
  yaml: "text/yaml",
  yml: "text/yaml",
};

/**
 * Best-effort media type for a stored file. Everything unrecognised — source
 * code above all — is `text/plain`, and so is anything a browser would render as
 * markup: these files are agent-written repo contents served from the same
 * origin as the dashboard.
 */
export function contentTypeOf(path: string): string {
  const extension = path.slice(path.lastIndexOf(".") + 1).toLowerCase();
  const type = CONTENT_TYPES[extension] ?? "text/plain";
  return type === "application/json" ? type : `${type}; charset=utf-8`;
}
