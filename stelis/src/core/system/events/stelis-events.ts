import { z } from "zod";
import { attachmentSchema } from "../../bots/definitions/attachment.js";
import { systemEvent } from "../../eventsourcing/definitions/event.js";
import { BOT_AVATAR_IDS } from "../../bots/definitions/bot-avatars.js";

const inputObject = z.record(z.string(), z.unknown());

export const Started = systemEvent("stelis.Started", z.object({}));

export const RunStarted = systemEvent(
  "stelis.RunStarted",
  z.object({
    runId: z.string(),
    runType: z.string(),
    tags: inputObject,
    machineId: z.string().optional(),
    machine: z.string().optional(),
  }),
);

export const RunSucceeded = systemEvent(
  "stelis.RunSucceeded",
  z.object({ runId: z.string(), data: inputObject }),
);

export const RunFailed = systemEvent(
  "stelis.RunFailed",
  z.object({ runId: z.string(), data: inputObject }),
);

export const RunCompletionRejected = systemEvent(
  "stelis.RunCompletionRejected",
  z.object({ runId: z.string(), issues: z.array(z.unknown()) }),
);

export const runLifecycleEvents = {
  RunStarted,
  RunSucceeded,
  RunFailed,
  RunCompletionRejected,
} as const;

export const RUN_LIFECYCLE_EVENT_TYPES: readonly string[] = Object.values(
  runLifecycleEvents,
).map((def) => def.name);

export const StepExited = systemEvent(
  "stelis.StepExited",
  z.object({ runId: z.string(), exitCode: z.number().int() }),
);

/** Someone pressed Enter or Esc in a run's terminal. */
export const TerminalKeyPressed = systemEvent(
  "stelis.TerminalKeyPressed",
  z.object({ runId: z.string(), key: z.enum(["enter", "escape"]) }),
);

export const CommandRejected = systemEvent(
  "stelis.CommandRejected",
  z.object({ commandId: z.string(), command: z.string(), reason: z.string() }),
);

export const CommandHandled = systemEvent(
  "stelis.CommandHandled",
  z.object({
    commandId: z.string(),
    command: z.string(),
    result: inputObject.optional(),
  }),
);

export const CommandFailed = systemEvent(
  "stelis.CommandFailed",
  z.object({
    commandId: z.string(),
    command: z.string(),
    reason: z.string(),
    cancelled: z.literal(true).optional(),
  }),
);

/** A machine process took the command; no other process runs its handler. */
export const CommandClaimed = systemEvent(
  "stelis.CommandClaimed",
  z.object({
    commandId: z.string(),
    command: z.string(),
    machineId: z.string(),
    machine: z.string(),
  }),
);

export const commandEvents = {
  CommandRejected,
  CommandHandled,
  CommandFailed,
  CommandClaimed,
} as const;

export const MachineStarted = systemEvent(
  "stelis.MachineStarted",
  z.object({
    machineId: z.string(),
    machine: z.string(),
    groups: z.array(z.string()),
  }),
  { version: 2, upcast: { 1: (payload) => ({ ...payload, groups: [] }) } },
);

export const MachineStopped = systemEvent(
  "stelis.MachineStopped",
  z.object({
    machineId: z.string(),
    machine: z.string(),
    reason: z.enum(["stopped", "lost"]),
  }),
);

export const machineEvents = { MachineStarted, MachineStopped } as const;

export const Subscription = z.object({
  bot: z.string().min(1),
  notify: z.enum(["all", "mentions"]),
});
export type Subscription = z.infer<typeof Subscription>;

/** Opens a channel, or sets the name and subscriptions of one already open. A `direct` channel is the user's direct message with its one bot. */
export const ChannelOpened = systemEvent(
  "stelis.ChannelOpened",
  z.object({
    channelId: z.string(),
    name: z.string(),
    bots: z.array(Subscription),
    direct: z.literal(true).optional(),
  }),
);

const mentions = z.array(z.string());

export const ChannelMessageReceived = systemEvent(
  "stelis.ChannelMessageReceived",
  z.object({
    channelId: z.string(),
    messageId: z.string(),
    threadId: z.string().optional(),
    content: z.string(),
    mentions,
    attachments: z.array(attachmentSchema).optional(),
  }),
);

export const ChannelMessageSent = systemEvent(
  "stelis.ChannelMessageSent",
  z.object({
    channelId: z.string(),
    authorId: z.string(),
    messageId: z.string(),
    threadId: z.string().optional(),
    content: z.string(),
    mentions,
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
    done: z.literal(true).optional(),
  }),
);

export const ChannelSystemMessagePosted = systemEvent(
  "stelis.ChannelSystemMessagePosted",
  z.object({
    channelId: z.string(),
    messageId: z.string(),
    threadId: z.string().optional(),
    content: z.string(),
    mentions,
    data: inputObject.optional(),
  }),
);

/** The next notification in the conversation starts a new session for every bot in it. */
export const ChannelSessionReset = systemEvent(
  "stelis.ChannelSessionReset",
  z.object({ channelId: z.string(), threadId: z.string().optional() }),
);

export const ThreadDirectorySet = systemEvent(
  "stelis.ThreadDirectorySet",
  z.object({ channelId: z.string(), threadId: z.string(), cwd: z.string() }),
);

export const channelEvents = {
  ChannelOpened,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  ChannelSessionReset,
  ThreadDirectorySet,
} as const;

export const CHANNEL_EVENT_TYPES: readonly string[] = Object.values(
  channelEvents,
).map((def) => def.name);

export const ThreadStage = z.object({
  workflow: z.string(),
  stage: z.string(),
  bot: z.string().optional(),
});
export type ThreadStage = z.infer<typeof ThreadStage>;

export const ThreadStageStatus = z.enum(["succeeded", "failed"]);
export type ThreadStageStatus = z.infer<typeof ThreadStageStatus>;

export const ThreadWorkflowStarted = systemEvent(
  "stelis.ThreadWorkflowStarted",
  z.object({
    channelId: z.string(),
    threadId: z.string(),
    workflow: z.string(),
    stages: z.array(ThreadStage).min(1),
    input: inputObject,
  }),
);

export const ThreadStageStarted = systemEvent(
  "stelis.ThreadStageStarted",
  z.object({
    channelId: z.string(),
    threadId: z.string(),
    workflow: z.string(),
    stage: z.string(),
    stepId: z.string(),
    bot: z.string().optional(),
  }),
);

export const ThreadStageEnded = systemEvent(
  "stelis.ThreadStageEnded",
  z.object({
    channelId: z.string(),
    threadId: z.string(),
    workflow: z.string(),
    stage: z.string(),
    stepId: z.string(),
    status: ThreadStageStatus,
    reason: z.string().optional(),
    messageId: z.string().optional(),
    stopped: z.literal(true).optional(),
  }),
);

export const ThreadWorkflowEnded = systemEvent(
  "stelis.ThreadWorkflowEnded",
  z.object({
    channelId: z.string(),
    threadId: z.string(),
    workflow: z.string(),
    status: ThreadStageStatus,
    stopped: z.literal(true).optional(),
  }),
);

export const threadWorkflowEvents = {
  ThreadWorkflowStarted,
  ThreadStageStarted,
  ThreadStageEnded,
  ThreadWorkflowEnded,
} as const;

/** The `data` of a stage's system message; the message that starts a bot stage has no `stepId`, as its own id is the step's. */
export const ThreadStageMessage = z.strictObject({
  workflow: z.string(),
  stage: z.string(),
  stepId: z.string().optional(),
  status: z.enum(["started", ...ThreadStageStatus.options]),
  stopped: z.literal(true).optional(),
  reason: z.string().optional(),
});
export type ThreadStageMessage = z.infer<typeof ThreadStageMessage>;

/** A bot session began a tool call; `summary` is the one-line form the chat shows. */
export const ChannelToolStarted = systemEvent(
  "stelis.ChannelToolStarted",
  z.object({
    channelId: z.string(),
    bot: z.string(),
    threadId: z.string().optional(),
    callId: z.string().min(1),
    tool: z.string().min(1),
    summary: z.string(),
    input: inputObject.optional(),
  }),
);

export const ChannelToolFinished = systemEvent(
  "stelis.ChannelToolFinished",
  z.object({
    channelId: z.string(),
    bot: z.string(),
    callId: z.string().min(1),
    output: z.string().optional(),
    error: z.string().optional(),
    durationMs: z.number().nonnegative().optional(),
  }),
);

export const channelToolEvents = {
  ChannelToolStarted,
  ChannelToolFinished,
} as const;

export const DynamicBotCreated = systemEvent(
  "stelis.DynamicBotCreated",
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()),
    prompt: z.string().optional(),
    avatar: z.enum(BOT_AVATAR_IDS).optional(),
  }),
);

export const DynamicBotUpdated = systemEvent(
  "stelis.DynamicBotUpdated",
  DynamicBotCreated.schema,
);

export const BotSettingsUpdated = systemEvent(
  "stelis.BotSettingsUpdated",
  z.object({
    id: z.string().min(1),
    config: z.record(z.string(), z.json()),
  }),
);

export const SessionTypeSettingsUpdated = systemEvent(
  "stelis.SessionTypeSettingsUpdated",
  z.object({
    id: z.string().min(1),
    config: z.record(z.string(), z.json()),
  }),
);

/** Claude started a turn in a session's run: its first prompt or one typed into its terminal. */
export const SessionTurnStarted = systemEvent(
  "stelis.SessionTurnStarted",
  z.object({ runId: z.string(), sessionId: z.string() }),
);

export const SessionTurnEnded = systemEvent(
  "stelis.SessionTurnEnded",
  z.object({
    runId: z.string(),
    sessionId: z.string(),
    message: z.string().optional(),
  }),
);

export const SessionTitled = systemEvent(
  "stelis.SessionTitled",
  z.object({
    runId: z.string(),
    sessionId: z.string(),
    title: z.string().min(1),
  }),
);

export const sessionEvents = {
  SessionTypeSettingsUpdated,
  SessionTurnStarted,
  SessionTurnEnded,
  SessionTitled,
} as const;

export const ProcessManagerSucceeded = systemEvent(
  "stelis.ProcessManagerSucceeded",
  z.object({ processManagerId: z.string(), name: z.string() }),
);

export const ProcessManagerFailed = systemEvent(
  "stelis.ProcessManagerFailed",
  z.object({
    processManagerId: z.string(),
    name: z.string(),
    reason: z.string(),
  }),
);

export const ProcessManagerCancelled = systemEvent(
  "stelis.ProcessManagerCancelled",
  z.object({
    processManagerId: z.string(),
    name: z.string(),
    reason: z.string(),
  }),
);

export const CronTriggered = systemEvent(
  "stelis.CronTriggered",
  z.object({
    processManager: z.string(),
    expression: z.string(),
    scheduledAt: z.string().datetime(),
  }),
);

export const processManagerEvents = {
  ProcessManagerSucceeded,
  ProcessManagerFailed,
  ProcessManagerCancelled,
  CronTriggered,
} as const;

export const stelisEvents = {
  Started,
  DynamicBotCreated,
  DynamicBotUpdated,
  BotSettingsUpdated,
  ...runLifecycleEvents,
  StepExited,
  TerminalKeyPressed,
  ...commandEvents,
  ...machineEvents,
  ...channelEvents,
  ...channelToolEvents,
  ...threadWorkflowEvents,
  ...processManagerEvents,
  ...sessionEvents,
} as const;
