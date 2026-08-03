// Every event Orchid emits itself, under the reserved `orchid.*` namespace: the
// task lifecycle transitions, and each Orchid task's outcome events. Adding one
// means declaring it here and folding it into `orchidEvents`, so an append can
// resolve its type — nothing outside this file changes.

import { z } from "zod";
import { CHECKPOINT_PHASES } from "./checkpoints/checkpoint-phase.js";
import { systemEvent } from "./event-store/event.js";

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

// A claim given up without an outcome: the task goes back to pending, claimable
// again. Not a failure — no outcome event fires and the work is still to be
// done. Recorded when a task session dies still holding its task.
export const TaskReleased = systemEvent(
  "orchid.TaskReleased",
  z.object({ taskId: z.string(), reason: z.string() }),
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

// Every lifecycle event, keyed. The task board is a fold over these, so it
// survives restarts. `pipelineId`/correlation live in the envelope, not the
// payload.
export const taskLifecycleEvents = {
  TaskDispatched,
  TaskClaimed,
  TaskReleased,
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

// One answer per question key, so an agent reads `answers.base` for the question
// it asked under `base`.
const keyedStrings = z.record(z.string(), z.string());

export const AskAnswered = systemEvent(
  "orchid.AskAnswered",
  z.object({ parentTaskId: z.string(), answers: keyedStrings }),
);

export const AskAbandoned = systemEvent(
  "orchid.AskAbandoned",
  z.object({ parentTaskId: z.string(), reason: z.string() }),
);

// The ask's outcome events, keyed. Outcome events are not lifecycle events, so
// these stay out of `TASK_LIFECYCLE_EVENT_TYPES`.
export const askEvents = { AskAnswered, AskAbandoned } as const;

// A file captured at a checkpoint. `before`/`after` are **refs** — URL paths
// under `/changes/` — never contents, so the log stays a log. A file the server
// declined to store (over the size cap, or binary) carries `skipped` and no refs.
const checkpointFile = z.object({
  path: z.string(),
  status: z.string(),
  before: z.string().optional(),
  after: z.string().optional(),
  skipped: z.object({ reason: z.string() }).optional(),
});

// Recorded when a worker uploads the code state around a task: the working tree
// as claimed, and what the task changed by the time it completed. A checkpoint
// is an observation, not a transition — the board folds it through untouched.
export const CodeCheckpointed = systemEvent(
  "orchid.CodeCheckpointed",
  z.object({
    taskId: z.string(),
    phase: z.enum(CHECKPOINT_PHASES),
    baseSha: z.string(),
    commits: z
      .array(
        z.object({
          sha: z.string(),
          message: z.string(),
          files: z.array(z.string()),
        }),
      )
      .optional(),
    files: z.array(checkpointFile),
  }),
);

// Recorded when a hosted feeder's `start` throws or rejects: a crash is a fact
// about the system, and `restartInMs` says when the host will try again.
export const FeederCrashed = systemEvent(
  "orchid.FeederCrashed",
  z.object({ name: z.string(), error: z.string(), restartInMs: z.number() }),
);

// Every `orchid.*` event definition, keyed for the append registry. An append
// resolves its type here and throws on a miss, so every system event belongs in
// this aggregate — including each system task's outcome events.
export const orchidEvents = {
  ...taskLifecycleEvents,
  ...askEvents,
  CodeCheckpointed,
  FeederCrashed,
} as const;
