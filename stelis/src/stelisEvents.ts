// Every event Stelis emits itself, under the reserved `stelis.*` namespace: the
// task lifecycle transitions, and each Stelis task's outcome events. Adding one
// means declaring it here and folding it into `stelisEvents`, so an append can
// resolve its type. Nothing outside this file changes.

import { z } from "zod";
import { EVENT_KINDS, systemEvent } from "./event-store/event.js";
import { BOT_AVATAR_IDS } from "./bots/bot-avatars.js";

// A task's arbitrary, already-validated input object.
const inputObject = z.record(z.string(), z.unknown());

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

const connectorBoundary = z.object({
  messageId: z.string().optional(),
  timestamp: z.string().datetime({ offset: true }),
  includeMessage: z.boolean().optional(),
});

const connectorChannel = z.object({
  connectionId: z.string(),
  subscriptionId: z.string(),
  channelId: z.string(),
  boundary: connectorBoundary,
});

export const ConnectorChannelInitialized = systemEvent(
  "stelis.ConnectorChannelInitialized",
  connectorChannel,
);

export const ConnectorCheckpointAdvanced = systemEvent(
  "stelis.ConnectorCheckpointAdvanced",
  connectorChannel,
);

export const ConnectorConversationDiscovered = systemEvent(
  "stelis.ConnectorConversationDiscovered",
  z.object({
    connectionId: z.string(),
    subscriptionId: z.string(),
    channelId: z.string(),
    userId: z.string(),
  }),
);

export const connectorEvents = {
  ConnectorChannelInitialized,
  ConnectorCheckpointAdvanced,
  ConnectorConversationDiscovered,
} as const;

// A chat's transport: the API alone, or the Discord channel the chat happens in.
const chatChannel = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("api") }),
  z.object({ kind: z.literal("discord"), connectionId: z.string(), channelId: z.string() }),
]);

export type ChatChannel = z.infer<typeof chatChannel>;

const chatAuthor = z.object({ id: z.string(), name: z.string().optional() });

export const ChatOpened = systemEvent(
  "stelis.ChatOpened",
  z.object({ chatId: z.string(), bot: z.string(), channel: chatChannel }),
);

export const ChatMessageReceived = systemEvent(
  "stelis.ChatMessageReceived",
  z.object({
    chatId: z.string(),
    messageId: z.string(),
    content: z.string(),
    author: chatAuthor.optional(),
  }),
);

export const ChatMessageSent = systemEvent(
  "stelis.ChatMessageSent",
  z.object({ chatId: z.string(), messageId: z.string(), content: z.string() }),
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

// `message` may interpolate the envelope: `{{type}}`, `{{payload}}`, `{{payload.field}}`.
export const botTrigger = z.object({
  kind: z.enum(EVENT_KINDS),
  type: z.string().min(1),
  message: z.string().min(1),
});

export type BotTrigger = z.infer<typeof botTrigger>;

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
    triggers: z.array(botTrigger).optional(),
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

export const workflowEvents = { WorkflowSucceeded, WorkflowFailed } as const;

// Every `stelis.*` event definition, keyed for the append registry. An append
// resolves its type here and throws on a miss, so every system event belongs in
// this aggregate, including each system task's outcome events.
export const stelisEvents = {
  DynamicBotCreated,
  DynamicBotUpdated,
  ...taskLifecycleEvents,
  ...workflowStepEvents,
  ...commandEvents,
  ...connectorEvents,
  ...chatEvents,
  ...botSessionEvents,
  ...workflowEvents,
} as const;
