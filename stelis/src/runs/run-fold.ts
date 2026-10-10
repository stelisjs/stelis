// Run state as a fold over the lifecycle events; there is no runs table. The
// pure fold and nothing else: the live board that replays it lives beside this
// file, and a browser folding the same log through `stelisjs/react` loads
// this module alone.

import type { Envelope } from "../event-store/event.js";
import { RUN_LIFECYCLE_EVENT_TYPES, RunFailed, RunStarted, RunSucceeded } from "../stelisEvents.js";

export type RunStatus = "running" | "succeeded" | "failed";

// The folded state of a single run: everything derivable from its lifecycle
// events. Immutable: the fold replaces a run's entry rather than mutating it.
export interface RunState {
  runId: string;
  runType: string;
  input: Record<string, unknown>;
  workflowId?: string;
  correlationId: string;
  startedAt: Date;
  // Global log position of the start event, the board's ordering key.
  startedPosition: number;
  status: RunStatus;
  // Payload of the terminal event, present once the run is succeeded/failed.
  data?: Record<string, unknown>;
}

// The whole board: runId → state. The fold's accumulator.
export type RunMap = ReadonlyMap<string, RunState>;

// Called when the fold ignores an event it can't apply (unknown run, invalid
// transition). Injected rather than hardcoded so hosts choose where warnings go.
export type WarningHook = (message: string) => void;

const noop: WarningHook = () => {};

export function isTerminal(status: RunStatus): status is "succeeded" | "failed" {
  return status === "succeeded" || status === "failed";
}

// Applies one lifecycle event to the board, returning the next board. Pure and
// total: events for unknown runs or invalid transitions are ignored (routed to
// `warn`) and non-lifecycle events pass through untouched, so a full replay
// never throws.
export function foldRun(state: RunMap, event: Envelope, warn: WarningHook = noop): RunMap {
  const runId = lifecycleRunId(event);
  if (runId === undefined) return state;
  const run = state.get(runId);
  const next = foldRunState(run, event, warn);
  return next === run || next === undefined ? state : replace(state, next);
}

// The run a lifecycle event is about, or undefined for any other event.
export function lifecycleRunId(event: Envelope): string | undefined {
  if (!RUN_LIFECYCLE_EVENT_TYPES.includes(event.type)) return undefined;
  const runId = (event.payload as { runId?: unknown } | null)?.runId;
  return typeof runId === "string" ? runId : undefined;
}

// One run's slice of `foldRun`: `run` is undefined until its start. Returns
// `run` itself when the event doesn't apply.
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
    return {
      runId: event.payload.runId,
      runType: event.payload.runType,
      input: event.payload.input,
      workflowId: event.workflowId,
      correlationId: event.correlationId,
      startedAt: event.timestamp,
      startedPosition: event.position,
      status: "running",
    };
  }

  // Double completion is ignored.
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

// Applies `update` to a known, running run. Unknown or already-terminal runs
// are ignored with a warning.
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
    warn(`Ignoring ${event.type} for already-terminal run "${runId}" (${run.status}).`);
    return run;
  }
  return { ...run, ...update };
}

function replace(state: RunMap, run: RunState): RunMap {
  const next = new Map(state);
  next.set(run.runId, run);
  return next;
}
