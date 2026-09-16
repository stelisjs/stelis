// Every task Stelis defines and registers itself, under the reserved `stelis.*`
// namespace, and that a user never declares in config. Adding one means
// declaring it here and adding it to `stelisTasks`.

import { z } from "zod";
import {
  BotSessionFailed,
  BotSessionSucceeded,
  WorkflowStepFailed,
  WorkflowStepSucceeded,
} from "./stelisEvents.js";
import { RESERVED_TASK_PREFIX, task, type TaskDef } from "./tasks/task.js";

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
  [WORKFLOW_STEP_TASK_TYPE]: workflowStepTask,
  [BOT_SESSION_TASK_TYPE]: botSessionTask,
};
