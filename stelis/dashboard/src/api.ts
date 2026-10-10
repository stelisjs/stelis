import { useEffect, useEffectEvent, useState } from "react";
import { reason, useStelisClient } from "stelisjs/react";

export { reason };

export interface SessionHealth {
  runId: string;
  runType: string;
  status: "running" | "exited";
  exitCode?: number;
  uptimeMs?: number;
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

export interface RunLogSummary {
  runId: string;
  bytes: number;
  lastAt: string;
}

export interface Snapshot<T> {
  value: T;
  error?: string;
}

const POLL_MS = 1_000;

export function useSnapshot<T>(path: string, initial: T): Snapshot<T> {
  const client = useStelisClient();
  const [snapshot, setSnapshot] = useState<Snapshot<T>>({ value: initial });

  useEffect(() => {
    const controller = new AbortController();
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

function useFetchOnce<T>(path: string, extract: (body: unknown) => T): T | { error: string } | {} {
  const client = useStelisClient();
  const [state, setState] = useState<T | { error: string } | {}>({});
  const [source, setSource] = useState({ client, path });
  if (source.client !== client || source.path !== path) {
    setSource({ client, path });
    setState({});
  }
  const parse = useEffectEvent(extract);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const response = await fetch(`${client.url}${path}`, { signal: controller.signal });
        const body: unknown = await response.json().catch(() => undefined);
        if (!response.ok) throw new Error(failure(response, body));
        setState(parse(body));
      } catch (err) {
        if (controller.signal.aborted) return;
        setState({ error: reason(err) });
      }
    })();
    return () => controller.abort();
  }, [client, path]);

  return state;
}

export interface RunLog {
  output?: string;
  error?: string;
}

export function useRunLog(runId: string): RunLog {
  return useFetchOnce(`/api/runs/${encodeURIComponent(runId)}/logs`, (body) => ({
    output: (body as { chunks: string[] }).chunks.join(""),
  })) as RunLog;
}

export function failure(response: Response, body: unknown): string {
  const message = (body as { error?: { message?: string } } | undefined)?.error?.message;
  return message ?? `${response.status} ${response.statusText}`;
}
