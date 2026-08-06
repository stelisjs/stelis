// `orchid success` and `orchid fail`: the two ways a session finishes a task,
// and the rejected data it is expected to correct and send again.

import { checkpointingEnabled, collectCompletion, type CheckpointFlag } from "./checkpoint.js";
import { ApiError, CliError, request, resolveBaseUrl } from "./shared.js";

export interface CompleteOptions {
  task?: string;
  // The outcome fields, as a JSON object.
  data?: string;
  server?: string;
  // `--code-checkpoint[=false]`: record what the task changed.
  codeCheckpoint?: CheckpointFlag;
}

export type Completion = "success" | "fail";

// A completion the outcome event's schema rejected. The task is untouched, so
// the issues are what the caller needs to try again.
const REJECTED = "invalid_completion_data";

export async function complete(
  kind: Completion,
  options: CompleteOptions = {},
): Promise<void> {
  const taskId = options.task?.trim();
  if (taskId === undefined || taskId === "") {
    throw new CliError(`Usage: orchid ${kind} --task <id> [--data '{"…": "…"}']`);
  }
  const data = parseData(options.data);
  const checkpointing = await checkpointingEnabled(options.codeCheckpoint);

  const baseUrl = await resolveBaseUrl(options.server);
  // Collected before the completion so the tree is read as it was when the task
  // finished, uploaded after so a rejected completion the caller sends again does
  // not record two checkpoints of one ending.
  const checkpoint = checkpointing
    ? await collectCompletion(kind, baseUrl, taskId)
    : undefined;

  let result: { orphaned?: boolean } | undefined;
  try {
    result = await request(baseUrl, `/api/tasks/${encodeURIComponent(taskId)}/${kind}`, {
      method: "POST",
      body: { data },
    });
  } catch (err) {
    if (err instanceof ApiError && err.code === REJECTED) {
      throw new CliError([err.message, ...issueLines(err.details)].join("\n"));
    }
    throw err;
  }
  await checkpoint?.upload();

  console.log(`${taskId} ${kind === "success" ? "succeeded" : "failed"}`);
  if (result?.orphaned === true) {
    console.log(
      "orphaned outcome — the pipeline that dispatched this task is no longer live, " +
        "so a human should re-trigger it. The work itself is recorded.",
    );
  }
}

// The `--data` object. An outcome is a set of fields merged over the task's
// input, so anything but an object is a mistake the server would only report
// less clearly.
export function parseData(json: string | undefined): Record<string, unknown> {
  if (json === undefined) return {};

  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (err) {
    throw new CliError(`--data is not valid JSON: ${(err as Error).message}`);
  }
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new CliError(`--data must be a JSON object of outcome fields, not ${describe(parsed)}.`);
  }
  return parsed as Record<string, unknown>;
}

function describe(value: unknown): string {
  if (value === null) return "null";
  return Array.isArray(value) ? "an array" : `a ${typeof value}`;
}

// The zod issues behind a rejected completion, one field per line.
function issueLines(details: unknown): string[] {
  if (!Array.isArray(details)) return [];
  return details.map((issue) => {
    const { path, message } = issue as { path?: unknown[]; message?: string };
    const field = Array.isArray(path) && path.length > 0 ? path.join(".") : "(whole payload)";
    return `  ${field}: ${message ?? "invalid"}`;
  });
}
