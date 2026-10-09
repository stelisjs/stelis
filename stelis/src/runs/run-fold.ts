// Run state as a fold over the lifecycle events; there is no runs table. The
// pure fold and nothing else: the live board that replays it lives beside this
// file, and a browser folding the same log through `stelisjs/react` loads
// this module alone.

import type { Envelope } from "../event-store/event.js";
import { RunFailed, RunStarted, RunSucceeded } from "../stelisEvents.js";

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
  if (RunStarted.is(event)) {
    const { runId } = event.payload;
    if (state.has(runId)) {
      warn(`Ignoring ${event.type} for already-started run "${runId}".`);
      return state;
    }
    return replace(state, {
      runId,
      runType: event.payload.runType,
      input: event.payload.input,
      workflowId: event.workflowId,
      correlationId: event.correlationId,
      startedAt: event.timestamp,
      startedPosition: event.position,
      status: "running",
    });
  }

  // Double completion is ignored.
  if (RunSucceeded.is(event)) {
    return transition(state, event, event.payload.runId, warn, (run) => ({
      ...run,
      status: "succeeded",
      data: event.payload.data,
    }));
  }

  if (RunFailed.is(event)) {
    return transition(state, event, event.payload.runId, warn, (run) => ({
      ...run,
      status: "failed",
      data: event.payload.data,
    }));
  }

  return state;
}

// Applies `update` to a known, running run. Unknown or already-terminal runs
// are ignored with a warning.
function transition(
  state: RunMap,
  event: Envelope,
  runId: string,
  warn: WarningHook,
  update: (run: RunState) => RunState,
): RunMap {
  const run = state.get(runId);
  if (run === undefined) {
    warn(`Ignoring ${event.type} for unknown run "${runId}".`);
    return state;
  }
  if (isTerminal(run.status)) {
    warn(`Ignoring ${event.type} for already-terminal run "${runId}" (${run.status}).`);
    return state;
  }
  const next = update(run);
  return next === run ? state : replace(state, next);
}

function replace(state: RunMap, run: RunState): RunMap {
  const next = new Map(state);
  next.set(run.runId, run);
  return next;
}
