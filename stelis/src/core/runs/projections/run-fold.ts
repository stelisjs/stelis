import type { Envelope } from "../../eventsourcing/definitions/event.js";
import {
  RUN_LIFECYCLE_EVENT_TYPES,
  RunFailed,
  RunStarted,
  RunSucceeded,
} from "../../system/events/stelis-events.js";

export type RunStatus = "running" | "succeeded" | "failed";

export interface RunState {
  runId: string;
  runType: string;
  tags: Record<string, unknown>;
  correlationId: string;
  startedAt: Date;
  startedPosition: number;
  status: RunStatus;
  data?: Record<string, unknown>;
  machineId?: string;
  machine?: string;
}

export type RunMap = ReadonlyMap<string, RunState>;

export type WarningHook = (message: string) => void;

const noop: WarningHook = () => {};

export function isTerminal(
  status: RunStatus,
): status is "succeeded" | "failed" {
  return status === "succeeded" || status === "failed";
}

export function foldRun(
  state: RunMap,
  event: Envelope,
  warn: WarningHook = noop,
): RunMap {
  const runId = lifecycleRunId(event);
  if (runId === undefined) {
    return state;
  }
  const run = state.get(runId);
  const next = foldRunState(run, event, warn);
  return next === run || next === undefined ? state : replace(state, next);
}

export function lifecycleRunId(event: Envelope): string | undefined {
  if (!RUN_LIFECYCLE_EVENT_TYPES.includes(event.type)) {
    return undefined;
  }
  const runId = (event.payload as { runId?: unknown } | null)?.runId;
  return typeof runId === "string" ? runId : undefined;
}

export function foldRunState(
  run: RunState | undefined,
  event: Envelope,
  warn: WarningHook = noop,
): RunState | undefined {
  if (RunStarted.is(event)) {
    if (run !== undefined) {
      warn(`Ignoring ${event.type} for already-started run "${run.runId}".`);
      return run;
    }
    const { machineId, machine } = event.payload;
    return {
      runId: event.payload.runId,
      runType: event.payload.runType,
      tags: event.payload.tags,
      correlationId: event.correlationId,
      startedAt: event.timestamp,
      startedPosition: event.position,
      status: "running",
      ...(machineId === undefined ? {} : { machineId }),
      ...(machine === undefined ? {} : { machine }),
    };
  }

  if (RunSucceeded.is(event)) {
    return transition(run, event, event.payload.runId, warn, {
      status: "succeeded",
      data: event.payload.data,
    });
  }

  if (RunFailed.is(event)) {
    return transition(run, event, event.payload.runId, warn, {
      status: "failed",
      data: event.payload.data,
    });
  }

  return run;
}

function transition(
  run: RunState | undefined,
  event: Envelope,
  runId: string,
  warn: WarningHook,
  update: Pick<RunState, "status" | "data">,
): RunState | undefined {
  if (run === undefined) {
    warn(`Ignoring ${event.type} for unknown run "${runId}".`);
    return run;
  }
  if (isTerminal(run.status)) {
    warn(
      `Ignoring ${event.type} for already-terminal run "${runId}" (${run.status}).`,
    );
    return run;
  }
  return { ...run, ...update };
}

function replace(state: RunMap, run: RunState): RunMap {
  const next = new Map(state);
  next.set(run.runId, run);
  return next;
}
