// Every task Stelis defines and registers itself, under the reserved `stelis.*`
// namespace, and that a user never declares in config. Adding one means
// declaring it here and adding it to `stelisTasks`.

import { z } from "zod";
import {
  AskAbandoned,
  AskAnswered,
  BotSessionFailed,
  BotSessionSucceeded,
  WorkflowStepFailed,
  WorkflowStepSucceeded,
} from "./stelisEvents.js";
import { RESERVED_TASK_PREFIX, task, type TaskDef } from "./tasks/task.js";

// The reserved type the ask task is registered under, beside the user's
// `config.tasks`.
export const ASK_TASK_TYPE = `${RESERVED_TASK_PREFIX}ask`;

/**
 * The system task for questions from an agent session to the human who can
 * answer them, dispatched against the task that raised them (see
 * `TaskService.askFor`). Everything else about it is an ordinary task: it is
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
  // A human normally reaches an ask through `stelis answer` or the dashboard
  // rather than by reading this, but an ask is an ordinary task and an ordinary
  // task says what its work is.
  prompt: ({ taskId, input }) =>
    [
      `Task ${input.parentTaskId} is waiting on answers to these questions:`,
      ...Object.entries(input.questions).map(([key, question]) => `  ${key}: ${question}`),
      "",
      `Answer them with: stelis answer ${taskId} --${"<key>"}="…"`,
    ].join("\n"),
});

export const WORKFLOW_STEP_TASK_TYPE = `${RESERVED_TASK_PREFIX}workflow.step`;

/**
 * One Run per `execute` call. No `prompt`: the command carries its own
 * instructions. The success schema is per step, so the outcomes here are loose.
 */
export const workflowStepTask = task({
  input: z.object({
    workflow: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    reopen: z.string().optional(),
  }),
  onSuccess: WorkflowStepSucceeded,
  onFail: WorkflowStepFailed,
});

export const BOT_SESSION_TASK_TYPE = `${RESERVED_TASK_PREFIX}bot.session`;

/**
 * One Run per bot session: the process a chat message starts. No `prompt`: the
 * rendered one is spliced into the command. The exit code is the outcome.
 */
export const botSessionTask = task({
  input: z.object({
    bot: z.string(),
    chatId: z.string(),
    command: z.string(),
    cwd: z.string().optional(),
    // Launched through the bot's `reopen`: continues the chat's conversation.
    reopen: z.boolean().optional(),
  }),
  onSuccess: BotSessionSucceeded,
  onFail: BotSessionFailed,
});

// Reserved task type → definition, for every system task. Resolvable without the
// user declaring anything in `config.tasks`.
export const stelisTasks: Record<string, TaskDef> = {
  [ASK_TASK_TYPE]: askTask,
  [WORKFLOW_STEP_TASK_TYPE]: workflowStepTask,
  [BOT_SESSION_TASK_TYPE]: botSessionTask,
};
