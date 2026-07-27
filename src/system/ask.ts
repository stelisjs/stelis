// The ask: the one task Orchid ships, for a question from a worker to the human
// who can answer it, plus the events its outcomes emit.

import { z } from "zod";
import { systemEvent } from "../event.js";
import { RESERVED_TASK_PREFIX, task } from "../task.js";

// The reserved type the ask task is registered under, beside the user's
// `config.tasks`.
export const ASK_TASK_TYPE = `${RESERVED_TASK_PREFIX}ask`;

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
    questions: keyedStrings,
  }),
  onSuccess: AskAnswered,
  onFail: AskAbandoned,
});

// The ask's outcome events, keyed. Folded into `systemEvents` for registration:
// an append resolves its type through the event registry. Outcome events are not
// lifecycle events, so these stay out of `TASK_LIFECYCLE_EVENT_TYPES`.
export const askEvents = { AskAnswered, AskAbandoned } as const;
