// Waiting on a task's outcome: the long-poll loop behind `stelis ask` and
// `stelis wait`, and how the outcome it returns reads in a terminal.

import { ApiError, CliError, isStringRecord, request, resolveBaseUrl } from "./shared.js";

export interface WaitOptions {
  server?: string;
}

const USAGE = "stelis wait <ask-id | workflow-id>";

// A task's terminal state and the data its completion carried, as the wait
// endpoint returns it.
interface Outcome {
  status: "succeeded" | "failed";
  data: Record<string, unknown>;
}

// How a workflow instance ended, as its wait endpoint returns it.
export interface WorkflowOutcome {
  workflowId: string;
  name: string;
  status: "succeeded" | "failed" | "abandoned";
  result?: Record<string, unknown>;
  reason?: string;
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

// `stelis wait`: the poll on its own, with nothing asked. Takes any task id,
// waiting is not ask-specific, and a workflow id, which `stelis run` prints.
export async function wait(
  taskId: string | undefined,
  options: WaitOptions = {},
): Promise<void> {
  const id = taskId?.trim();
  if (id === undefined || id === "") throw new CliError(`Usage: ${USAGE}`);

  const baseUrl = await resolveBaseUrl(options.server);
  try {
    reportOutcome(id, await pollOutcome(baseUrl, id));
  } catch (err) {
    if (!(err instanceof ApiError) || err.code !== "unknown_task") throw err;
    // Not a task: a workflow id says how its instance ended instead.
    let outcome: WorkflowOutcome;
    try {
      outcome = await pollWorkflow(baseUrl, id);
    } catch (fallback) {
      if (fallback instanceof ApiError && fallback.code === "unknown_workflow") {
        throw new CliError(`No task or workflow instance "${id}".`);
      }
      throw fallback;
    }
    reportWorkflow(outcome);
  }
}

/**
 * Blocks until the workflow instance ends. The endpoint answers `{ pending }`
 * once its own wait elapses, so the poll re-enters.
 */
export async function pollWorkflow(baseUrl: string, workflowId: string): Promise<WorkflowOutcome> {
  const path = `/api/workflows/${encodeURIComponent(workflowId)}/wait`;
  for (;;) {
    const body = await request<WorkflowOutcome | { pending: true }>(baseUrl, path);
    if (body !== undefined && !("pending" in body)) return body;
  }
}

// The instance's result as JSON on success, so a session parses it; anything
// else is a failure the caller hears about as one.
export function reportWorkflow(outcome: WorkflowOutcome): void {
  if (outcome.status !== "succeeded") {
    throw new CliError(
      `workflow ${outcome.name} (${outcome.workflowId}) ${outcome.status}: ${outcome.reason ?? "no reason given"}`,
    );
  }
  console.log(JSON.stringify({ workflowId: outcome.workflowId, name: outcome.name, result: outcome.result ?? {} }, null, 2));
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
