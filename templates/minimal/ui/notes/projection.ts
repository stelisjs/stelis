import { RunStarted, RunSucceeded, WORKFLOW_STEP_RUN_TYPE, type Envelope } from "stelisjs/react";
import { Tick } from "../../events/events.ts";

export interface Note {
  id: string;
  n: number;
  runId?: string;
  line?: string;
}

export interface State {
  notes: Note[];
}

export const initial: State = { notes: [] };

export function notes(state: State, e: Envelope): State {
  if (Tick.is(e)) {
    const { n } = e.payload;
    return { notes: [...state.notes, { id: e.correlationId, n }] };
  }
  if (
    RunStarted.is(e) &&
    e.payload.runType === WORKFLOW_STEP_RUN_TYPE &&
    (e.payload.input as { workflow?: string }).workflow === "noteOnTick"
  ) {
    const { runId } = e.payload;
    return {
      notes: state.notes.map((note) => (note.id === e.correlationId ? { ...note, runId } : note)),
    };
  }
  if (RunSucceeded.is(e)) {
    const { runId, data } = e.payload;
    if (!state.notes.some((note) => note.runId === runId)) return state;
    const line = typeof data["line"] === "string" ? data["line"] : "";
    return {
      notes: state.notes.map((note) => (note.runId === runId ? { ...note, line } : note)),
    };
  }
  return state;
}
