// Every task Orchid defines and registers itself, under the reserved `orchid.*`
// namespace, and that a user never declares in config. The ask is today's only
// one; another means declaring it here and adding it to `orchidTasks`.

import { z } from "zod";
import { AskAbandoned, AskAnswered } from "./orchidEvents.js";
import { RESERVED_TASK_PREFIX, task, type TaskDef } from "./tasks/task.js";

// The reserved type the ask task is registered under, beside the user's
// `config.tasks`.
export const ASK_TASK_TYPE = `${RESERVED_TASK_PREFIX}ask`;

/**
 * The system task for questions from an agent session to the human who can
 * answer them, dispatched against the task that raised them (see
 * `TaskService.askFor`). Everything else about it is an ordinary task — it is
 * claimed, filtered, folded and completed like any other, and a human is simply
 * the worker who takes it.
 */
export const askTask = task({
  input: z.object({
    parentTaskId: z.string(),
    // One question per key, answered under the same key.
    questions: z.record(z.string(), z.string()),
  }),
  onSuccess: AskAnswered,
  onFail: AskAbandoned,
});

// Reserved task type → definition, for every system task. Resolvable without the
// user declaring anything in `config.tasks`.
export const orchidTasks: Record<string, TaskDef> = { [ASK_TASK_TYPE]: askTask };
