import { z } from "zod";
import { attachmentSchema } from "../bots/attachment.js";
import { systemEvent } from "../events/event.js";
import { systemCommand, systemQuery, uiCommand } from "../events/command.js";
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

export const RUN_LIFECYCLE_EVENT_TYPES: readonly string[] = Object.values(runLifecycleEvents).map(
  (def) => def.name,
);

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
  z.object({ machineId: z.string(), machine: z.string() }),
);

export const MachineStopped = systemEvent(
  "stelis.MachineStopped",
  z.object({ machineId: z.string(), machine: z.string(), reason: z.enum(["stopped", "lost"]) }),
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
    endOn: z
      .string()
      .optional()
      .describe("The event or command type that ends the run; Claude's next turn end by default."),
    ...SessionOptions.shape,
  }),
  { result: SessionEnd },
);

export const CreateDynamicBot = systemCommand(
  "stelis.CreateDynamicBot",
  z.strictObject({
    name: z.string().trim().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()).default({}),
    newSessionPrompt: z.string().optional(),
    avatar: z.enum(BOT_AVATAR_IDS).optional(),
  }),
);

export const UpdateDynamicBot = systemCommand(
  "stelis.UpdateDynamicBot",
  z.strictObject({
    id: z.string().min(1),
    name: z.string().trim().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()).default({}),
    newSessionPrompt: z.string().optional(),
    avatar: z.enum(BOT_AVATAR_IDS).optional(),
    version: z.number().int().positive(),
  }),
);

export const UpdateBotSettings = systemCommand(
  "stelis.UpdateBotSettings",
  z.strictObject({
    bot: z.string().min(1),
    config: z.record(z.string(), z.json()).default({}),
    version: z.number().int().nonnegative(),
  }),
);

export const OpenChat = systemCommand("stelis.OpenChat", z.object({ bot: z.string().min(1) }), {
  result: z.object({ chatId: z.string() }),
});

export const StopChat = systemCommand("stelis.StopChat", z.object({ chatId: z.string().min(1) }), {
  result: z.object({ stopped: z.boolean() }),
});

export const ReopenRun = systemCommand("stelis.ReopenRun", z.object({ runId: z.string().min(1) }));

/** Reads the title Claude Code gave a session's conversation and records it when it changed. */
export const ReadSessionTitle = systemCommand(
  "stelis.ReadSessionTitle",
  z.object({ runId: z.string().min(1) }),
  { result: z.object({ title: z.string().optional() }) },
);

export const ChatView = z.discriminatedUnion("screen", [
  z.object({
    screen: z.literal("chat"),
    bot: z.string().min(1).optional(),
    /** The bot's settings instead of its conversation. */
    settings: z.boolean().optional(),
    newBot: z.boolean().optional(),
  }),
  z.object({ screen: z.literal("runs") }),
  z.object({ screen: z.literal("monitoring") }),
  z.object({
    screen: z.literal("settings"),
    section: z.enum(["plugins", "sessionTypes"]).optional(),
    plugin: z.string().min(1).optional(),
    sessionType: z.string().min(1).optional(),
  }),
]);
export type ChatView = z.infer<typeof ChatView>;

/** Opens the `Chat` widget on the view, as clicking through to it does. */
export const ShowChat = uiCommand("stelis.ShowChat", ChatView);

export const CloseChat = uiCommand("stelis.CloseChat", z.object({}));

export const stelisCommands = {
  SendChatMessage,
  SendBotReply,
  ExecuteCliCommand,
  RunAgentSession,
  CreateDynamicBot,
  UpdateDynamicBot,
  UpdateBotSettings,
  OpenChat,
  StopChat,
  ReopenRun,
  ReadSessionTitle,
} as const;

export const ListBots = systemQuery("stelis.ListBots", z.object({}));

export const ListDynamicBotTemplates = systemQuery("stelis.ListDynamicBotTemplates", z.object({}));

/** The command a dynamic bot would start its sessions with; nothing is saved. */
export const PreviewDynamicBot = systemQuery("stelis.PreviewDynamicBot", CreateDynamicBot.schema);

export const ListChats = systemQuery(
  "stelis.ListChats",
  z.object({ bot: z.string().min(1).optional() }),
);

export const ReadChat = systemQuery(
  "stelis.ReadChat",
  z.object({
    chatId: z.string().min(1),
    after: z.string().min(1).optional().describe("Only messages after this message id."),
    from: z.enum(["user", "bot"]).optional(),
  }),
);

export const ListRuns = systemQuery(
  "stelis.ListRuns",
  z.object({ type: z.string().min(1).optional().describe("Only runs of this run type.") }),
);

export const ReadRun = systemQuery("stelis.ReadRun", z.object({ runId: z.string().min(1) }));

export const ReadRunLogs = systemQuery(
  "stelis.ReadRunLogs",
  z.object({ runId: z.string().min(1) }),
);

const logCursor = z
  .string()
  .regex(/^[0-9]+$/, { abort: true })
  .refine((value) => BigInt(value) <= 9223372036854775807n, "Log cursors are 64-bit.");

export const ReadLogEntries = systemQuery(
  "stelis.ReadLogEntries",
  z
    .object({
      before: logCursor.optional(),
      after: logCursor.optional(),
      runIds: z.array(z.string().min(1)).optional(),
    })
    .refine((value) => value.before === undefined || value.after === undefined, {
      message: "Use one cursor, before or after.",
    }),
);

export const ListProcessManagers = systemQuery("stelis.ListProcessManagers", z.object({}));

export const ListInFlightCommands = systemQuery("stelis.ListInFlightCommands", z.object({}));

export const ListMachines = systemQuery("stelis.ListMachines", z.object({}));

export const ListPlugins = systemQuery("stelis.ListPlugins", z.object({}));

export const ReadPluginOptions = systemQuery(
  "stelis.ReadPluginOptions",
  z.object({ plugin: z.string().min(1), source: z.string().min(1) }),
);

export const ReadRegistry = systemQuery("stelis.ReadRegistry", z.object({}));

export const stelisQueries = {
  ListBots,
  ListDynamicBotTemplates,
  PreviewDynamicBot,
  ListChats,
  ReadChat,
  ListRuns,
  ReadRun,
  ReadRunLogs,
  ReadLogEntries,
  ListProcessManagers,
  ListInFlightCommands,
  ListMachines,
  ListPlugins,
  ReadPluginOptions,
  ReadRegistry,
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

export const SessionTitled = systemEvent(
  "stelis.SessionTitled",
  z.object({ runId: z.string(), sessionId: z.string(), title: z.string().min(1) }),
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
  StepExited,
  TerminalKeyPressed,
  ...commandEvents,
  ...machineEvents,
  ...chatEvents,
  ...chatToolEvents,
  ...processManagerEvents,
  ...sessionEvents,
} as const;
