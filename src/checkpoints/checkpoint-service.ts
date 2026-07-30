// The operation behind `POST /api/tasks/:id/checkpoint`: reads the multipart
// upload, decides which files are worth storing, writes them under `.changes/`,
// and records `orchid.CodeCheckpointed` with refs to them.

import { z } from "zod";
import type { EventLog } from "../event-store/event-log.js";
import { CodeCheckpointed } from "../orchidEvents.js";
import { isTerminal, type TaskState } from "../tasks/task-board.js";
import { HttpError, TaskAlreadyTerminal, UnknownTask } from "../utils/errors.js";
import {
  assertSafeRelativePath,
  assertSafeSegment,
  checkpointRef,
  CheckpointStore,
  isCheckpointSide,
  type CheckpointSide,
} from "./checkpoint-store.js";
import { MalformedMultipart, readMultipart, type PartConsumer } from "./multipart.js";

// Contents above this are refs to nothing useful — a diff view cannot show them
// and the log would carry a ref that costs a megabyte to fetch.
export const DEFAULT_MAX_FILE_BYTES = 1024 * 1024;

// Whole-upload ceiling, so one request cannot fill the disk with capped files.
export const DEFAULT_MAX_UPLOAD_BYTES = 64 * 1024 * 1024;

// Ceiling on a stated field. Fixed rather than tied to the per-file cap: a
// project that caps contents tightly still has a `commits` list to state.
const MAX_FIELD_BYTES = 1024 * 1024;

// Why a file's contents were not stored. Stable tokens: a UI renders them, it
// does not read them.
export const SKIP_TOO_LARGE = "too-large";
export const SKIP_BINARY = "binary";

// Status is the worker's git status for the file; the server never infers it.
const DEFAULT_STATUS = "modified";

// What the CLI states about the checkpoint besides the file contents. `files`
// carries each changed file's git status — the parts carry only bytes.
const fields = z.object({
  phase: z.enum(["claim", "success", "fail"]),
  baseSha: z.string().min(1),
  commits: z
    .array(z.object({ sha: z.string(), message: z.string(), files: z.array(z.string()) }))
    .optional(),
  files: z.array(z.object({ path: z.string(), status: z.string() })).optional(),
  // The lifecycle event that prompted the checkpoint, so the log links the two.
  causationId: z.string().optional(),
});

type CheckpointFields = z.infer<typeof fields>;

// A task's folded state as this service needs it. `TaskBoard` satisfies it.
export interface CheckpointTaskLookup {
  get(taskId: string): TaskState | undefined;
}

export interface CheckpointServiceOptions {
  log: EventLog;
  taskBoard: CheckpointTaskLookup;
  // The orchid project root — the directory holding `config.ts`. `.changes/`
  // is resolved against it.
  projectRoot: string;
  maxFileBytes?: number;
  maxUploadBytes?: number;
}

// What the endpoint answers with: the recorded event's id and the file entries
// it carries, so a CLI can report what was stored and what was skipped.
export interface CheckpointResult {
  eventId: string;
  files: CheckpointFileEntry[];
}

export interface CheckpointFileEntry {
  path: string;
  status: string;
  before?: string;
  after?: string;
  skipped?: { reason: string };
}

const SERVICE_ORIGIN = "server";

// A file's captured sides while the upload is being read.
interface Capture {
  status?: string;
  contents: Partial<Record<CheckpointSide, Buffer>>;
  skipped?: string;
}

/**
 * Stores a task's captured file contents and records the checkpoint. Contents
 * live on disk under `.changes/`; the event carries only the URLs they are
 * served under, so the log never grows by the size of a repository.
 */
export class CheckpointService {
  readonly #log: EventLog;
  readonly #board: CheckpointTaskLookup;
  readonly #store: CheckpointStore;
  readonly #maxFileBytes: number;
  readonly #maxUploadBytes: number;

  constructor(options: CheckpointServiceOptions) {
    this.#log = options.log;
    this.#board = options.taskBoard;
    this.#store = new CheckpointStore(options.projectRoot);
    this.#maxFileBytes = options.maxFileBytes ?? DEFAULT_MAX_FILE_BYTES;
    this.#maxUploadBytes = options.maxUploadBytes ?? DEFAULT_MAX_UPLOAD_BYTES;
  }

  /**
   * Reads the multipart `body`, stores what it may, and appends
   * `orchid.CodeCheckpointed`. Nothing is written until the whole body has
   * parsed, so a rejected path leaves `.changes/` untouched.
   */
  async record(
    taskId: string,
    contentType: string,
    body: AsyncIterable<Uint8Array>,
  ): Promise<CheckpointResult> {
    assertSafeSegment(taskId, "task id");
    const task = this.#board.get(taskId);
    if (task === undefined) throw new UnknownTask(taskId);

    const { fields: stated, captures } = await this.#readUpload(contentType, body);

    // A claim checkpoint describes a task about to be worked; one for a task
    // that is already done describes nothing. A success/fail checkpoint is the
    // opposite — the completion is exactly what it reports on.
    if (stated.phase === "claim" && isTerminal(task.status)) {
      throw new TaskAlreadyTerminal(taskId, task.status);
    }
    if (stated.phase === "claim" && stated.commits !== undefined) {
      throw new HttpError(
        400,
        "invalid_checkpoint",
        "`commits` belongs to a success or fail checkpoint, not a claim.",
      );
    }

    for (const { path, status } of stated.files ?? []) {
      assertSafeRelativePath(path);
      capture(captures, path).status = status;
    }

    const files: CheckpointFileEntry[] = [];
    for (const [path, held] of captures) {
      const entry: CheckpointFileEntry = { path, status: held.status ?? DEFAULT_STATUS };
      if (held.skipped !== undefined) {
        // One unusable side makes the pair unusable, so the counterpart is not
        // stored either — a half-diff is worse than a stated skip.
        entry.skipped = { reason: held.skipped };
      } else {
        for (const [side, contents] of Object.entries(held.contents) as [
          CheckpointSide,
          Buffer,
        ][]) {
          await this.#store.write(taskId, side, path, contents);
          entry[side] = checkpointRef(taskId, side, path);
        }
      }
      files.push(entry);
    }

    const [envelope] = await this.#log.append(
      CodeCheckpointed.create({
        taskId,
        phase: stated.phase,
        baseSha: stated.baseSha,
        commits: stated.commits,
        files,
      }),
      {
        origin: SERVICE_ORIGIN,
        taskId,
        causationId: stated.causationId,
        correlationId: task.correlationId,
        pipelineId: task.pipelineId,
      },
    );

    return { eventId: envelope!.id, files };
  }

  // The stored contents behind a `/changes/` request.
  read(taskId: string, side: CheckpointSide, path: string): Promise<Buffer | undefined> {
    return this.#store.read(taskId, side, path);
  }

  // Parses the body into the stated fields plus one capture per file path,
  // dropping the contents of anything capped or binary as it goes.
  async #readUpload(
    contentType: string,
    body: AsyncIterable<Uint8Array>,
  ): Promise<{ fields: CheckpointFields; captures: Map<string, Capture> }> {
    const raw: Record<string, string> = {};
    const captures = new Map<string, Capture>();
    let uploaded = 0;

    const onPart = (part: { name: string }): PartConsumer => {
      const separator = part.name.indexOf(":");
      const side = separator === -1 ? undefined : part.name.slice(0, separator);
      if (side === undefined || !isCheckpointSide(side)) {
        return textField(part.name, raw);
      }

      const path = part.name.slice(separator + 1);
      assertSafeRelativePath(path);
      const held = capture(captures, path);
      const chunks: Buffer[] = [];
      let size = 0;
      let skipped: string | undefined = held.skipped;

      return {
        chunk: (data) => {
          if (skipped !== undefined) return;
          // A null byte anywhere in the file makes it binary, so every chunk is
          // sniffed rather than just the first.
          if (data.includes(0)) skipped = SKIP_BINARY;
          else if (size + data.length > this.#maxFileBytes) skipped = SKIP_TOO_LARGE;
          if (skipped !== undefined) {
            // What was read is dead weight now, and nothing further is kept.
            uploaded -= size;
            size = 0;
            chunks.length = 0;
            return;
          }
          size += data.length;
          uploaded += data.length;
          if (uploaded > this.#maxUploadBytes) {
            throw new HttpError(
              413,
              "checkpoint_too_large",
              `Checkpoint upload exceeds ${this.#maxUploadBytes} bytes.`,
            );
          }
          chunks.push(data);
        },
        end: () => {
          if (skipped === undefined) {
            held.contents[side] = Buffer.concat(chunks);
          } else {
            held.skipped = skipped;
            held.contents = {};
          }
        },
      };
    };

    try {
      await readMultipart(body, contentType, onPart);
    } catch (err) {
      if (err instanceof MalformedMultipart) {
        throw new HttpError(400, "invalid_multipart", err.message);
      }
      throw err;
    }

    return { fields: parseFields(raw), captures };
  }
}

// Fields arrive as parts too, and are small enough to buffer whole.
function textField(name: string, into: Record<string, string>): PartConsumer {
  const chunks: Buffer[] = [];
  let size = 0;
  return {
    chunk: (data) => {
      if ((size += data.length) > MAX_FIELD_BYTES) {
        throw new HttpError(400, "invalid_checkpoint", `Field "${name}" is too large.`);
      }
      chunks.push(data);
    },
    end: () => {
      into[name] = Buffer.concat(chunks).toString("utf8");
    },
  };
}

function capture(captures: Map<string, Capture>, path: string): Capture {
  let held = captures.get(path);
  if (held === undefined) {
    held = { contents: {} };
    captures.set(path, held);
  }
  return held;
}

// `commits` and `files` travel as JSON in their own fields; everything else is a
// plain string.
function parseFields(raw: Record<string, string>): CheckpointFields {
  const parsed = fields.safeParse({
    ...raw,
    commits: json(raw, "commits"),
    files: json(raw, "files"),
  });
  if (!parsed.success) {
    throw new HttpError(
      400,
      "invalid_checkpoint",
      "Checkpoint must state { phase, baseSha, commits?, files?, causationId? }.",
      parsed.error.issues,
    );
  }
  return parsed.data;
}

function json(raw: Record<string, string>, field: string): unknown {
  const value = raw[field];
  if (value === undefined) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    throw new HttpError(400, "invalid_checkpoint", `Field "${field}" is not valid JSON.`);
  }
}
