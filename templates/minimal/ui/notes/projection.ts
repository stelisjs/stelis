import { TaskDispatched, TaskSucceeded, WORKFLOW_STEP_TASK_TYPE, type Envelope } from "stelisjs/react";
import { Tick } from "../../events/events.ts";

export interface Note {
  id: string;
  n: number;
  taskId?: string;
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
    TaskDispatched.is(e) &&
    e.payload.taskType === WORKFLOW_STEP_TASK_TYPE &&
    (e.payload.input as { workflow?: string }).workflow === "noteOnTick"
  ) {
    const { taskId } = e.payload;
    return {
      notes: state.notes.map((note) =>
        note.id === e.correlationId ? { ...note, taskId } : note,
      ),
    };
  }
  if (TaskSucceeded.is(e)) {
    const { taskId, data } = e.payload;
    if (!state.notes.some((note) => note.taskId === taskId)) return state;
    const line = typeof data["line"] === "string" ? data["line"] : "";
    return {
      notes: state.notes.map((note) => (note.taskId === taskId ? { ...note, line } : note)),
    };
  }
  return state;
}
