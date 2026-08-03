// The parts of the system that are not in the log: machine state and feeder
// health live in the running process's memory, so they are read over HTTP rather
// than folded. Refetched whenever the projection grows, since everything that
// changes either of them is an event.
//
// The response shapes are declared here rather than imported: they are a wire
// contract, and the modules that produce them are server-only.

import { useEffect, useState } from "react";
import { useOrchidClient } from "event-orchid/react";

export interface OrphanedOutcome {
  eventId: string;
  type: string;
  position: number;
  taskId?: string;
}

export interface PipelineInstance {
  pipelineId: string;
  name: string;
  status: "running" | "done" | "failed" | "abandoned";
  // xstate's state value: a string, or an object for nested states.
  stateValue?: unknown;
  context?: unknown;
  startedAtPosition: number;
  triggerEventId?: string;
  endedAtPosition?: number;
  orphanedOutcomes: OrphanedOutcome[];
}

export interface FeederHealth {
  name: string;
  status: string;
  crashes: number;
  lastError?: string;
  restartInMs?: number;
}

export interface LaunchHealth {
  name: string;
  status: "running" | "restarting" | "stopped";
  restarts: number;
  exitCode?: number;
  uptimeMs?: number;
}

export interface SessionHealth {
  taskId: string;
  taskType: string;
  status: "running" | "exited";
  exitCode?: number;
  uptimeMs?: number;
}

// One task's recorded session output as `GET /api/logs` lists it. `lastAt` is a
// date over JSON, so it arrives as a string.
export interface TaskLogSummary {
  taskId: string;
  bytes: number;
  lastAt: string;
}

export interface Snapshot<T> {
  value: T;
  // What the last fetch failed with, so a panel says the numbers are stale
  // rather than silently showing the ones before them.
  error?: string;
}

// How often a panel refreshes. Polled rather than refetched per event: the event
// that changes a snapshot reaches the browser and the process that folds it
// independently, so a refetch driven by the event can read the state from just
// before it was applied — and on a busy log it fires per event, which is a
// request storm for two endpoints that change at human speed.
const POLL_MS = 1_000;

/** Fetches `path` on mount and every {@link POLL_MS} after. */
export function useSnapshot<T>(path: string, initial: T): Snapshot<T> {
  const client = useOrchidClient();
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({ value: initial });

  useEffect(() => {
    const controller = new AbortController();
    // One request at a time: a slow answer must not land on top of a newer one.
    let inFlight = false;
    const load = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const response = await fetch(`${client.url}${path}`, { signal: controller.signal });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        setSnapshot({ value: (await response.json()) as T });
      } catch (err) {
        if (controller.signal.aborted) return;
        // The last good value is kept: a dashboard that empties its panels on a
        // dropped request is worse than one that says the panel is stale.
        setSnapshot((previous) => ({ ...previous, error: reason(err) }));
      } finally {
        inFlight = false;
      }
    };

    void load();
    const timer = setInterval(() => void load(), POLL_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, [client, path]);

  return snapshot;
}

export interface TaskPrompt {
  // The prompt, or `null` for a task type that defines none. Undefined while the
  // fetch is still in flight.
  prompt?: string | null;
  error?: string;
}

/**
 * What a claim of this task would tell its worker. Fetched once rather than
 * polled: a task's input is fixed at dispatch, so its prompt never changes.
 */
export function useTaskPrompt(taskId: string): TaskPrompt {
  const client = useOrchidClient();
  const [state, setState] = useState<TaskPrompt>({});

  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void (async () => {
      try {
        const path = `/api/tasks/${encodeURIComponent(taskId)}/prompt`;
        const response = await fetch(`${client.url}${path}`, { signal: controller.signal });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) throw new Error(failure(response, body));
        setState({ prompt: (body as { prompt: string | null }).prompt });
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ error: reason(err) });
      }
    })();
    return () => controller.abort();
  }, [client, taskId]);

  return state;
}

export interface TaskLog {
  // The recorded output, joined as it was written. Undefined while the fetch is
  // still in flight; the empty string for a task with nothing recorded.
  output?: string;
  error?: string;
}

/**
 * One task's recorded session output. Fetched once rather than polled: a session
 * still writing has a live terminal on the tasks tab. Reopening the row re-reads it.
 */
export function useTaskLog(taskId: string): TaskLog {
  const client = useOrchidClient();
  const [state, setState] = useState<TaskLog>({});

  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void (async () => {
      try {
        const path = `/api/tasks/${encodeURIComponent(taskId)}/logs`;
        const response = await fetch(`${client.url}${path}`, { signal: controller.signal });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) throw new Error(failure(response, body));
        setState({ output: (body as { chunks: string[] }).chunks.join("") });
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ error: reason(err) });
      }
    })();
    return () => controller.abort();
  }, [client, taskId]);

  return state;
}

// A checkpoint's captured file contents. A ref the checkpoint does not carry —
// a file that did not exist on that side — is the empty string.
export async function fetchContents(
  baseUrl: string,
  ref: string | undefined,
  signal: AbortSignal,
): Promise<string> {
  if (ref === undefined) return "";
  const response = await fetch(`${baseUrl}${ref}`, { signal });
  if (!response.ok) throw new Error(`${ref}: ${response.status} ${response.statusText}`);
  return await response.text();
}

export function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

// The server's own message where there is one: a broken task `prompt` names the
// definition at fault, and "500 Internal Server Error" would lose it.
function failure(response: Response, body: unknown): string {
  const message = (body as { error?: { message?: string } } | undefined)?.error?.message;
  return message ?? `${response.status} ${response.statusText}`;
}
