import {
  foldRun,
  isReservedEventName,
  type Envelope,
  type RunMap,
  type RunState,
} from "stelisjs/react";

export interface DashboardState {
  runs: RunMap;
  events: readonly Envelope[];
}

export const emptyDashboard: DashboardState = {
  runs: new Map(),
  events: [],
};

export function foldDashboard(state: DashboardState, event: Envelope): DashboardState {
  return {
    runs: foldRun(state.runs, event),
    events: [...state.events, event],
  };
}

export function listedRuns(state: DashboardState): RunState[] {
  return [...state.runs.values()].sort((a, b) => a.startedPosition - b.startedPosition);
}

export function eventCountsByRun(state: DashboardState): ReadonlyMap<string, number> {
  const counts = new Map<string, number>();
  for (const event of state.events) {
    if (event.runId === undefined || isReservedEventName(event.type)) continue;
    counts.set(event.runId, (counts.get(event.runId) ?? 0) + 1);
  }
  return counts;
}

export interface Lineage {
  causation: Envelope[];
  correlated: Envelope[];
}

export function causationOf(state: DashboardState, event: Envelope): Envelope[] {
  const byId = new Map(state.events.map((e) => [e.id, e]));
  const causation: Envelope[] = [];
  let current: Envelope | undefined = event;
  const seen = new Set<string>();
  while (current !== undefined && !seen.has(current.id)) {
    seen.add(current.id);
    causation.unshift(current);
    current = current.causationId === undefined ? undefined : byId.get(current.causationId);
  }
  return causation;
}

export function lineageOf(state: DashboardState, event: Envelope): Lineage {
  return {
    causation: causationOf(state, event),
    correlated: state.events.filter((e) => e.correlationId === event.correlationId),
  };
}
