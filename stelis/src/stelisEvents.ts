// Every event and command Stelis defines itself, under the reserved `stelis.*`
// namespace: the task lifecycle transitions, each Stelis task's outcome events,
// and the built-in commands. Adding one means declaring it here and folding it
// into `stelisEvents` or `stelisCommands`, so an append can resolve its type.
// Nothing outside this file changes.

import { z } from "zod";
import { attachmentSchema } from "./bots/attachment.js";
import { EVENT_KINDS, systemEvent } from "./event-store/event.js";
import { systemCommand } from "./event-store/command.js";
import { BOT_AVATAR_IDS } from "./bots/bot-avatars.js";

// A task's arbitrary, already-validated input object.
const inputObject = z.record(z.string(), z.unknown());

export const Started = systemEvent("stelis.Started", z.object({}));

export const TaskDispatched = systemEvent(
  "stelis.TaskDispatched",
  z.object({
    taskId: z.string(),
    taskType: z.string(),
    input: inputObject,
  }),
);

export const TaskClaimed = systemEvent("stelis.TaskClaimed", z.object({ taskId: z.string() }));

export const TaskSucceeded = systemEvent(
  "stelis.TaskSucceeded",
  z.object({ taskId: z.string(), data: inputObject }),
);

export const TaskFailed = systemEvent(
  "stelis.TaskFailed",
  z.object({ taskId: z.string(), data: inputObject }),
);

// Diagnostic, not a state transition: recorded when a completion's data fails
// its outcome schema so the rejection is visible on the bus. The board folds it
// through as a no-op, leaving the task's state untouched.
export const TaskCompletionRejected = systemEvent(
  "stelis.TaskCompletionRejected",
  z.object({ taskId: z.string(), issues: z.array(z.unknown()) }),
);

// Every lifecycle event, keyed. The task board is a fold over these, so it
// survives restarts. `workflowId`/correlation live in the envelope, not the
// payload.
export const taskLifecycleEvents = {
  TaskDispatched,
  TaskClaimed,
  TaskSucceeded,
  TaskFailed,
  TaskCompletionRejected,
} as const;

// The names of the lifecycle events, and nothing else: exactly what the task
// board folds, and the `types` filter for a board rebuild. A system task's
// outcome events do not belong here. The board folds such a task's own
// dispatch, claim and completion, like any task's, and never its outcome.
export const TASK_LIFECYCLE_EVENT_TYPES: readonly string[] = Object.values(taskLifecycleEvents).map(
  (def) => def.name,
);

// The real success shape is per step, from `execute({ result })`. Loose here, so
// the append registry admits whatever that schema accepted.
export const WorkflowStepSucceeded = systemEvent("stelis.WorkflowStepSucceeded", z.looseObject({}));

export const WorkflowStepFailed = systemEvent(
  "stelis.WorkflowStepFailed",
  z.looseObject({ exitCode: z.number().optional(), reason: z.string().optional() }),
);

// Outcome events, so they stay out of `TASK_LIFECYCLE_EVENT_TYPES`.
export const workflowStepEvents = { WorkflowStepSucceeded, WorkflowStepFailed } as const;

// A command whose handler failed before appending anything, so the refusal sits
// in the log beside the command it answers.
export const CommandRejected = systemEvent(
  "stelis.CommandRejected",
  z.object({ commandId: z.string(), command: z.string(), reason: z.string() }),
);

export const commandEvents = { CommandRejected } as const;

export const ChatOpened = systemEvent(
  "stelis.ChatOpened",
  z.object({ chatId: z.string(), bot: z.string() }),
);

export const ChatMessageReceived = systemEvent(
  "stelis.ChatMessageReceived",
  z.object({
    chatId: z.string(),
    bot: z.string(),
    messageId: z.string(),
    content: z.string(),
    attachments: z.array(attachmentSchema).optional(),
  }),
);

export const ChatMessageSent = systemEvent(
  "stelis.ChatMessageSent",
  z.object({
    chatId: z.string(),
    bot: z.string(),
    messageId: z.string(),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
  }),
);

export const chatEvents = { ChatOpened, ChatMessageReceived, ChatMessageSent } as const;

// What the chat board folds, and the `types` filter for its rebuild.
export const CHAT_EVENT_TYPES: readonly string[] = Object.values(chatEvents).map((def) => def.name);

// A bot session's outcome is its exit code, so both shapes are loose.
export const BotSessionSucceeded = systemEvent(
  "stelis.BotSessionSucceeded",
  z.looseObject({ exitCode: z.number().optional() }),
);

export const BotSessionFailed = systemEvent(
  "stelis.BotSessionFailed",
  z.looseObject({
    exitCode: z.number().optional(),
    reason: z.string().optional(),
    stopped: z.boolean().optional(),
  }),
);

export const botSessionEvents = { BotSessionSucceeded, BotSessionFailed } as const;

const triggerScalar = z.union([z.string(), z.number(), z.boolean()]);

// What starts a reaction: an entry of one kind and type, narrowed by `where`,
// whose keys are dotted payload paths compared for equality, a list matching any.
export const triggerOn = z.object({
  kind: z.enum(EVENT_KINDS),
  type: z.string().min(1),
  where: z.record(z.string().min(1), z.union([triggerScalar, z.array(triggerScalar)])).optional(),
});

// The command a trigger appends. Strings interpolate the firing envelope with
// `{{type}}`, `{{payload}}`, `{{payload.field}}`.
export const triggerDispatch = z.object({
  type: z.string().min(1),
  payload: z.record(z.string(), z.json()),
});

export const trigger = z.object({ on: triggerOn, dispatch: triggerDispatch });

export type Trigger = z.infer<typeof trigger>;

export const savedTrigger = trigger.extend({ id: z.string().min(1) });

export type SavedTrigger = z.infer<typeof savedTrigger>;

// Empty `where` and `dispatch.payload` values are blanks the user fills in before saving.
export const triggerTemplate = z.object({
  name: z.string().min(1),
  title: z.string().min(1),
  description: z.string().optional(),
  trigger,
});

export type TriggerTemplate = z.infer<typeof triggerTemplate>;

export const TriggerAdded = systemEvent("stelis.TriggerAdded", savedTrigger);

export const TriggerChanged = systemEvent("stelis.TriggerChanged", savedTrigger);

export const TriggerRemoved = systemEvent(
  "stelis.TriggerRemoved",
  z.object({ id: z.string().min(1) }),
);

export const triggerEvents = { TriggerAdded, TriggerChanged, TriggerRemoved } as const;

export const SendChatMessage = systemCommand(
  "stelis.SendChatMessage",
  z.object({
    bot: z.string().min(1),
    content: z.string(),
    chatId: z.string().min(1).optional().describe("Defaults to the bot's latest chat."),
    attachments: z.unknown().optional(),
  }),
);

export const SendBotReply = systemCommand(
  "stelis.SendBotReply",
  z.object({
    chatId: z.string().min(1),
    taskId: z.string().min(1),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
  }),
);

// Every `stelis.*` command definition, merged into the command registry beside
// the project's own.
export const stelisCommands = { SendChatMessage, SendBotReply } as const;

export const DynamicBotCreated = systemEvent(
  "stelis.DynamicBotCreated",
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()),
    newSessionPrompt: z.string().optional(),
    reopenedSessionPrompt: z.string().optional(),
    withinMs: z.number().nonnegative().optional(),
    avatar: z.enum(BOT_AVATAR_IDS).optional(),
  }),
);

export const DynamicBotUpdated = systemEvent("stelis.DynamicBotUpdated", DynamicBotCreated.schema);

// How a workflow instance ended, durable so a caller can wait on it after the
// instance itself is gone from memory. `result` is the handler's return value
// when that is a JSON object.
export const WorkflowSucceeded = systemEvent(
  "stelis.WorkflowSucceeded",
  z.object({
    workflowId: z.string(),
    name: z.string(),
    result: z.record(z.string(), z.unknown()).optional(),
  }),
);

export const WorkflowFailed = systemEvent(
  "stelis.WorkflowFailed",
  z.object({ workflowId: z.string(), name: z.string(), reason: z.string() }),
);

export const CronTriggered = systemEvent(
  "stelis.CronTriggered",
  z.object({ workflow: z.string(), expression: z.string(), scheduledAt: z.string().datetime() }),
);

export const WorkflowCancelled = systemEvent(
  "stelis.WorkflowCancelled",
  z.object({ workflowId: z.string(), name: z.string(), reason: z.string() }),
);

export const workflowEvents = {
  WorkflowSucceeded,
  WorkflowFailed,
  WorkflowCancelled,
  CronTriggered,
} as const;

// Every `stelis.*` event definition, keyed for the append registry. An append
// resolves its type here and throws on a miss, so every system event belongs in
// this aggregate, including each system task's outcome events.
export const stelisEvents = {
  Started,
  DynamicBotCreated,
  DynamicBotUpdated,
  ...taskLifecycleEvents,
  ...workflowStepEvents,
  ...commandEvents,
  ...chatEvents,
  ...botSessionEvents,
  ...workflowEvents,
  ...triggerEvents,
} as const;
