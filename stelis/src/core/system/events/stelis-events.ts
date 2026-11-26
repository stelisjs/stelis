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
    threadId: z.string().optional(),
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
    threadId: z.string().optional(),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
  }),
);

/** A message neither the user nor the bot wrote, which starts no bot session. */
export const ChatSystemMessagePosted = systemEvent(
  "stelis.ChatSystemMessagePosted",
  z.object({
    chatId: z.string(),
    bot: z.string(),
    messageId: z.string(),
    threadId: z.string().optional(),
    content: z.string(),
    data: inputObject.optional(),
  }),
);

/** The chat's next top-level message starts a new agent conversation. */
export const ChatSessionReset = systemEvent(
  "stelis.ChatSessionReset",
  z.object({ chatId: z.string(), bot: z.string() }),
);

export const chatEvents = {
  ChatOpened,
  ChatMessageReceived,
  ChatMessageSent,
  ChatSystemMessagePosted,
  ChatSessionReset,
} as const;

export const CHAT_EVENT_TYPES: readonly string[] = Object.values(
  chatEvents,
).map((def) => def.name);

/** A bot session began a tool call; `summary` is the one-line form the chat shows. */
export const ChatToolStarted = systemEvent(
  "stelis.ChatToolStarted",
  z.object({
    chatId: z.string(),
    bot: z.string(),
    threadId: z.string().optional(),
    callId: z.string().min(1),
    tool: z.string().min(1),
    summary: z.string(),
    input: inputObject.optional(),
  }),
);

export const ChatToolFinished = systemEvent(
  "stelis.ChatToolFinished",
  z.object({
    chatId: z.string(),
    bot: z.string(),
    callId: z.string().min(1),
    output: z.string().optional(),
    error: z.string().optional(),
    durationMs: z.number().nonnegative().optional(),
  }),
);

export const chatToolEvents = { ChatToolStarted, ChatToolFinished } as const;

export const DynamicBotCreated = systemEvent(
  "stelis.DynamicBotCreated",
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()),
    newSessionPrompt: z.string().optional(),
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
  ...chatEvents,
  ...chatToolEvents,
  ...processManagerEvents,
  ...sessionEvents,
} as const;
