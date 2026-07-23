import { z } from "zod";
import { systemEvent } from "./event.js";

// Reserved `orchid.*` lifecycle events. Each transition a task goes through is an
// event in the log, so the task board (see `task-board.ts`) is a fold over these
// and survives restarts. `pipelineId`/correlation live in the envelope, not the
// payload.

// A task's arbitrary, already-validated input object.
const inputObject = z.record(z.string(), z.unknown());

export const TaskDispatched = systemEvent(
  "orchid.TaskDispatched",
  z.object({
    taskId: z.string(),
    taskType: z.string(),
    input: inputObject,
    prompt: z.string().optional(),
    context: z.string().optional(),
  }),
);

export const TaskClaimed = systemEvent(
  "orchid.TaskClaimed",
  z.object({ taskId: z.string() }),
);

export const TaskAskPending = systemEvent(
  "orchid.TaskAskPending",
  z.object({
    taskId: z.string(),
    question: z.string(),
    context: z.string().optional(),
  }),
);

export const TaskAnswered = systemEvent(
  "orchid.TaskAnswered",
  z.object({ taskId: z.string(), answer: z.string() }),
);

export const TaskSucceeded = systemEvent(
  "orchid.TaskSucceeded",
  z.object({ taskId: z.string(), data: inputObject }),
);

export const TaskFailed = systemEvent(
  "orchid.TaskFailed",
  z.object({ taskId: z.string(), data: inputObject }),
);

// Every lifecycle event, keyed for registration and for filtering the log when
// the board rebuilds from history.
export const taskEvents = {
  TaskDispatched,
  TaskClaimed,
  TaskAskPending,
  TaskAnswered,
  TaskSucceeded,
  TaskFailed,
} as const;

// The names of the lifecycle events — the `types` filter for a board rebuild.
export const TASK_EVENT_TYPES: readonly string[] = Object.values(taskEvents).map(
  (def) => def.name,
);
