// Waiting on a task's outcome: the long-poll loop behind `orchid ask` and
// `orchid wait`, and how the outcome it returns reads in a terminal.

import { ApiError, CliError, request, resolveBaseUrl } from "./shared.js";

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

// The board folds an append asynchronously, so a task the server has just told
// us about can be unknown to a wait entered right behind it. Retried for this
// long before the miss is reported as one.
const UNKNOWN_TASK_GRACE_MS = 5_000;
const RETRY_DELAY_MS = 50;

// `orchid wait`: the poll on its own, with nothing asked. Takes any task id —
// waiting is not ask-specific.
export async function wait(
  taskId: string | undefined,
  options: WaitOptions = {},
): Promise<void> {
  if (taskId === undefined) throw new CliError(`Usage: ${USAGE}`);

  const baseUrl = await resolveBaseUrl(options.server);
  reportOutcome(taskId, await pollOutcome(baseUrl, taskId));
}

/**
 * Blocks until the task completes. The endpoint answers 204 once its own wait
 * elapses, which means "ask again" rather than "no outcome", so the poll simply
 * re-enters — a completion landing in between is still waiting for it.
 */
export async function pollOutcome(baseUrl: string, taskId: string): Promise<Outcome> {
  const path = `/api/tasks/${encodeURIComponent(taskId)}/wait`;
  const deadline = Date.now() + UNKNOWN_TASK_GRACE_MS;

  for (;;) {
    try {
      const outcome = await request<Outcome>(baseUrl, path);
      if (outcome !== undefined) return outcome;
    } catch (err) {
      const lagging =
        err instanceof ApiError && err.code === "unknown_task" && Date.now() < deadline;
      if (!lagging) throw err;
      await delay(RETRY_DELAY_MS);
    }
  }
}

/**
 * Prints what the wait was for: the answers, keyed as they were asked. A failed
 * outcome is an abandoned ask — the parent task completed underneath it — so
 * nothing is coming and the caller hears about it as a failure.
 */
export function reportOutcome(taskId: string, outcome: Outcome): void {
  if (outcome.status === "failed") {
    const { reason } = outcome.data;
    throw new CliError(
      `${taskId} closed without an answer: ${typeof reason === "string" ? reason : "no reason given"}`,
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

function isStringRecord(value: unknown): value is Record<string, string> {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Object.values(value).every((entry) => typeof entry === "string")
  );
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
