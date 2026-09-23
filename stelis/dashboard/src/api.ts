// The parts of the system that are not in the log: session health lives in the
// running process's memory, so it is read over HTTP rather than folded.
// Refetched whenever the projection grows, since everything that changes it is
// an event.
//
// The response shapes are declared here rather than imported: they are a wire
// contract, and the modules that produce them are server-only.

import { useEffect, useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";

export { reason };

export interface SessionHealth {
  taskId: string;
  taskType: string;
  status: "running" | "exited";
  exitCode?: number;
  uptimeMs?: number;
  // This run holds a `reopen` command of its own: a workflow step whose
  // `execute` declared one. Task sessions are covered per type instead, by the
  // snapshot's `reopenable` list.
  reopenable?: boolean;
}

export interface WorkflowDefinition {
  name: string;
  triggers: (
    | { kind: "cron"; expression: string; nextAt?: number }
    | { kind: "event" | "command"; name: string }
  )[];
  concurrency: { limit: number | null; onOverlap: "queue" | "restart" | "ignore" };
}

export interface WorkflowInstance {
  workflowId: string;
  name: string;
  status: "running" | "queued" | "done" | "failed" | "cancelled" | "abandoned";
  stepsCompleted: number;
  error?: string;
}

export interface WorkflowSnapshot {
  definitions: WorkflowDefinition[];
  workflows: WorkflowInstance[];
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
// before it was applied, and on a busy log it fires per event, which is a
// request storm for two endpoints that change at human speed.
const POLL_MS = 1_000;

/** Fetches `path` on mount and every {@link POLL_MS} after. */
export function useSnapshot<T>(path: string, initial: T): Snapshot<T> {
  const client = useStelisClient();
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

// Fetched once rather than polled, and re-read when the row is reopened.
function useFetchOnce<T>(path: string, extract: (body: unknown) => T): T | { error: string } | {} {
  const client = useStelisClient();
  const [state, setState] = useState<T | { error: string } | {}>({});

  useEffect(() => {
    const controller = new AbortController();
    setState({});
    void (async () => {
      try {
        const response = await fetch(`${client.url}${path}`, { signal: controller.signal });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) throw new Error(failure(response, body));
        setState(extract(body));
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ error: reason(err) });
      }
    })();
    return () => controller.abort();
  }, [client, path]);

  return state;
}

/**
 * What a claim of this task would tell its worker. A task's input is fixed at
 * dispatch, so its prompt never changes.
 */
export function useTaskPrompt(taskId: string): TaskPrompt {
  return useFetchOnce(`/api/tasks/${encodeURIComponent(taskId)}/prompt`, (body) => ({
    prompt: (body as { prompt: string | null }).prompt,
  })) as TaskPrompt;
}

export interface TaskLog {
  // The recorded output, joined as it was written. Undefined while the fetch is
  // still in flight; the empty string for a task with nothing recorded.
  output?: string;
  error?: string;
}

/**
 * One task's recorded session output. A session still writing has a live
 * terminal on the runs tab.
 */
export function useTaskLog(taskId: string): TaskLog {
  return useFetchOnce(`/api/tasks/${encodeURIComponent(taskId)}/logs`, (body) => ({
    output: (body as { chunks: string[] }).chunks.join(""),
  })) as TaskLog;
}

// The server's own message where there is one: a broken task `prompt` names the
// definition at fault, and "500 Internal Server Error" would lose it.
export function failure(response: Response, body: unknown): string {
  const message = (body as { error?: { message?: string } } | undefined)?.error?.message;
  return message ?? `${response.status} ${response.statusText}`;
}
