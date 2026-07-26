import { z } from "zod";
import { systemEvent } from "../event.js";

// The system events recording each transition a task goes through. The task
// board is a fold over these, so it survives restarts. `pipelineId`/correlation
// live in the envelope, not the payload.

// A task's arbitrary, already-validated input object.
const inputObject = z.record(z.string(), z.unknown());

export const TaskDispatched = systemEvent(
  "orchid.TaskDispatched",
  z.object({
    taskId: z.string(),
    taskType: z.string(),
    input: inputObject,
  }),
);

export const TaskClaimed = systemEvent(
  "orchid.TaskClaimed",
  z.object({ taskId: z.string() }),
);

export const TaskSucceeded = systemEvent(
  "orchid.TaskSucceeded",
  z.object({ taskId: z.string(), data: inputObject }),
);

export const TaskFailed = systemEvent(
  "orchid.TaskFailed",
  z.object({ taskId: z.string(), data: inputObject }),
);

// Diagnostic, not a state transition: recorded when a completion's data fails
// its outcome schema so the rejection is visible on the bus. The board folds it
// through as a no-op, leaving the task's state untouched.
export const TaskCompletionRejected = systemEvent(
  "orchid.TaskCompletionRejected",
  z.object({ taskId: z.string(), issues: z.array(z.unknown()) }),
);

// Every lifecycle event, keyed. Folded into `systemEvents` for registration.
export const taskLifecycleEvents = {
  TaskDispatched,
  TaskClaimed,
  TaskSucceeded,
  TaskFailed,
  TaskCompletionRejected,
} as const;

// The names of the lifecycle events, and nothing else: exactly what the task
// board folds, and the `types` filter for a board rebuild. A system task's
// outcome events do not belong here — the board folds such a task's own
// dispatch, claim and completion, like any task's, and never its outcome.
export const TASK_LIFECYCLE_EVENT_TYPES: readonly string[] = Object.values(
  taskLifecycleEvents,
).map((def) => def.name);
