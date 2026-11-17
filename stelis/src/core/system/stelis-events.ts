import { z } from "zod";
import { attachmentSchema } from "../bots/attachment.js";
import { systemEvent } from "../events/event.js";
import { systemCommand } from "../events/command.js";
import { BOT_AVATAR_IDS } from "../bots/bot-avatars.js";
import { SessionEnd, SessionOptions } from "../sessions/session-type.js";

const inputObject = z.record(z.string(), z.unknown());

export const Started = systemEvent("stelis.Started", z.object({}));

export const RunStarted = systemEvent(
  "stelis.RunStarted",
  z.object({
    runId: z.string(),
    runType: z.string(),
    tags: inputObject,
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

export const RUN_LIFECYCLE_EVENT_TYPES: readonly string[] = Object.values(runLifecycleEvents).map(
  (def) => def.name,
);

export const StepSucceeded = systemEvent("stelis.StepSucceeded", z.looseObject({}));

export const StepFailed = systemEvent(
  "stelis.StepFailed",
  z.looseObject({ exitCode: z.number().optional(), reason: z.string().optional() }),
);

export const StepExited = systemEvent(
  "stelis.StepExited",
  z.object({ runId: z.string(), exitCode: z.number().int() }),
);

export const stepEvents = { StepSucceeded, StepFailed, StepExited } as const;

export const CommandRejected = systemEvent(
  "stelis.CommandRejected",
  z.object({ commandId: z.string(), command: z.string(), reason: z.string() }),
);

export const CommandHandled = systemEvent(
  "stelis.CommandHandled",
  z.object({ commandId: z.string(), command: z.string(), result: inputObject.optional() }),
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

export const commandEvents = { CommandRejected, CommandHandled, CommandFailed } as const;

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
    attachments: z.array(attachmentSchema).optional(),
  }),
);

export const chatEvents = { ChatOpened, ChatMessageReceived, ChatMessageSent } as const;

export const CHAT_EVENT_TYPES: readonly string[] = Object.values(chatEvents).map((def) => def.name);

/** A bot session began a tool call; `summary` is the one-line form the chat shows. */
export const ChatToolStarted = systemEvent(
  "stelis.ChatToolStarted",
  z.object({
    chatId: z.string(),
    bot: z.string(),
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
    runId: z.string().min(1),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
  }),
);

/** What a CLI command's process did: its exit code and the end of what it wrote, as text. */
export const StepExit = z.object({ runId: z.string(), exitCode: z.number(), output: z.string() });
export type StepExit = z.infer<typeof StepExit>;

export const ExecuteCliCommand = systemCommand(
  "stelis.ExecuteCliCommand",
  z.object({
    command: z.string().min(1),
    cwd: z.string().optional(),
    tags: inputObject.optional().describe("Recorded on the run's stelis.RunStarted."),
  }),
  { result: StepExit },
);

export const RunAgentSession = systemCommand(
  "stelis.RunAgentSession",
  z.object({
    sessionType: z.string().min(1),
    cwd: z.string().optional(),
    values: z
      .record(z.string(), z.string())
      .optional()
      .describe("Values for the {{name}} placeholders in the type's prompt."),
    prompt: z.string().optional().describe("Sent in place of the type's prompt."),
    resume: z.string().optional().describe("The Claude session id to resume."),
    tags: inputObject.optional().describe("Recorded on the run beside the session."),
    endOn: z
      .string()
      .optional()
      .describe("The event or command type that ends the run; Claude's next turn end by default."),
    ...SessionOptions.shape,
  }),
  { result: SessionEnd },
);

export const stelisCommands = {
  SendChatMessage,
  SendBotReply,
  ExecuteCliCommand,
  RunAgentSession,
} as const;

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

export const DynamicBotUpdated = systemEvent("stelis.DynamicBotUpdated", DynamicBotCreated.schema);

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
  z.object({ runId: z.string(), sessionId: z.string(), message: z.string().optional() }),
);

export const sessionEvents = {
  SessionTypeSettingsUpdated,
  SessionTurnStarted,
  SessionTurnEnded,
} as const;

export const ProcessManagerSucceeded = systemEvent(
  "stelis.ProcessManagerSucceeded",
  z.object({ processManagerId: z.string(), name: z.string() }),
);

export const ProcessManagerFailed = systemEvent(
  "stelis.ProcessManagerFailed",
  z.object({ processManagerId: z.string(), name: z.string(), reason: z.string() }),
);

export const ProcessManagerCancelled = systemEvent(
  "stelis.ProcessManagerCancelled",
  z.object({ processManagerId: z.string(), name: z.string(), reason: z.string() }),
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
  ...stepEvents,
  ...commandEvents,
  ...chatEvents,
  ...chatToolEvents,
  ...botSessionEvents,
  ...processManagerEvents,
  ...sessionEvents,
} as const;
