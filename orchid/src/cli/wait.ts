// Waiting on a task's outcome: the long-poll loop behind `orchid ask` and
// `orchid wait`, and how the outcome it returns reads in a terminal.

import { ApiError, CliError, isStringRecord, request, resolveBaseUrl } from "./shared.js";

export interface WaitOptions {
  server?: string;
}

const USAGE = "orchid wait <ask-id>";

// A task's terminal state and the data its completion carried, as the wait
// endpoint returns it.
interface Outcome {
  status: "succeeded" | "failed";
  data: Record<string, unknown>;
}

export interface PollOptions {
  /**
   * How long an unknown task is taken for the board's fold trailing the dispatch
   * that created it rather than for a task that does not exist. Only a caller
   * that has just been told the task exists has any grace to give: the board
   * replays in full before the server accepts a request, so nothing else can be
   * ahead of it.
   */
  unknownGraceMs?: number;
}

const FIRST_RETRY_MS = 50;
const MAX_RETRY_MS = 500;

// `orchid wait`: the poll on its own, with nothing asked. Takes any task id,
// waiting is not ask-specific.
export async function wait(
  taskId: string | undefined,
  options: WaitOptions = {},
): Promise<void> {
  const id = taskId?.trim();
  if (id === undefined || id === "") throw new CliError(`Usage: ${USAGE}`);

  const baseUrl = await resolveBaseUrl(options.server);
  reportOutcome(id, await pollOutcome(baseUrl, id));
}

/**
 * Blocks until the task completes. The endpoint answers 204 once its own wait
 * elapses, which means "ask again" rather than "no outcome", so the poll simply
 * re-enters, and a completion landing in between is still waiting for it.
 */
export async function pollOutcome(
  baseUrl: string,
  taskId: string,
  options: PollOptions = {},
): Promise<Outcome> {
  const path = `/api/tasks/${encodeURIComponent(taskId)}/wait`;
  const grace = options.unknownGraceMs ?? 0;
  let waited = 0;
  let retryMs = FIRST_RETRY_MS;

  for (;;) {
    try {
      const outcome = await request<Outcome>(baseUrl, path);
      if (outcome !== undefined) return outcome;
    } catch (err) {
      if (!(err instanceof ApiError) || err.code !== "unknown_task" || waited >= grace) {
        throw err;
      }
      await delay(retryMs);
      waited += retryMs;
      retryMs = Math.min(retryMs * 2, MAX_RETRY_MS);
    }
  }
}

/**
 * Prints what the wait was for: the answers, keyed as they were asked. A failed
 * outcome, whether an ask abandoned because its parent task completed underneath
 * it or any other task that ended badly, means nothing is coming, so the caller hears
 * about it as a failure.
 */
export function reportOutcome(taskId: string, outcome: Outcome): void {
  if (outcome.status === "failed") {
    const { reason } = outcome.data;
    throw new CliError(
      `${taskId} failed: ${typeof reason === "string" ? reason : "no reason given"}`,
    );
  }

  const { answers } = outcome.data;
  if (isStringRecord(answers)) {
    for (const [key, value] of Object.entries(answers)) console.log(`${key}: ${value}`);
    return;
  }
  // Not an ask: `wait` takes any task id, and another task's outcome data has no
  // shape this command knows.
  console.log(JSON.stringify(outcome.data, null, 2));
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
