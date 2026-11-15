import { z } from "zod";
import { attachmentSchema } from "../bots/attachment.js";
import { EVENT_KINDS, systemEvent } from "../events/event.js";
import { systemCommand, systemQuery } from "../events/command.js";
import { BOT_AVATAR_IDS } from "../bots/bot-avatars.js";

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
  z.object({ chatId: z.string(), bot: z.string(), channelId: z.string().optional() }),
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

export const ChannelCreated = systemEvent(
  "stelis.ChannelCreated",
  z.object({ channelId: z.string(), name: z.string(), bots: z.array(z.string()) }),
);

export const ChannelBotsAssigned = systemEvent(
  "stelis.ChannelBotsAssigned",
  z.object({ channelId: z.string(), bots: z.array(z.string()) }),
);

export const ChannelDeleted = systemEvent(
  "stelis.ChannelDeleted",
  z.object({ channelId: z.string() }),
);

export const ChannelMessageReceived = systemEvent(
  "stelis.ChannelMessageReceived",
  z.object({
    channelId: z.string(),
    messageId: z.string(),
    content: z.string(),
    chatIds: z.array(z.string()),
    attachments: z.array(attachmentSchema).optional(),
  }),
);

export const channelEvents = {
  ChannelCreated,
  ChannelBotsAssigned,
  ChannelDeleted,
  ChannelMessageReceived,
} as const;

export const CHANNEL_EVENT_TYPES: readonly string[] = Object.values(channelEvents).map(
  (def) => def.name,
);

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

const triggerScalar = z.union([z.string(), z.number(), z.boolean()]);

export const triggerOn = z.object({
  kind: z.enum(EVENT_KINDS),
  type: z.string().min(1),
  where: z.record(z.string().min(1), z.union([triggerScalar, z.array(triggerScalar)])).optional(),
});

export const triggerDispatch = z.object({
  type: z.string().min(1),
  payload: z.record(z.string(), z.json()),
});

export const trigger = z.object({ on: triggerOn, dispatch: triggerDispatch });

export type Trigger = z.infer<typeof trigger>;

export const savedTrigger = z.object({
  on: triggerOn,
  dispatch: triggerDispatch,
  id: z.string().min(1),
});

export type SavedTrigger = z.infer<typeof savedTrigger>;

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
    runId: z.string().min(1),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
  }),
);

export const CreateChannel = systemCommand(
  "stelis.CreateChannel",
  z.object({ name: z.string().trim().min(1), bots: z.array(z.string().min(1)).default([]) }),
);

export const AssignChannelBots = systemCommand(
  "stelis.AssignChannelBots",
  z.object({ channelId: z.string().min(1), bots: z.array(z.string().min(1)) }),
);

export const DeleteChannel = systemCommand(
  "stelis.DeleteChannel",
  z.object({ channelId: z.string().min(1) }),
);

export const SendChannelMessage = systemCommand(
  "stelis.SendChannelMessage",
  z.object({
    channelId: z.string().min(1),
    content: z.string(),
    attachments: z.unknown().optional(),
  }),
);

export const stelisCommands = {
  SendChatMessage,
  SendBotReply,
  CreateChannel,
  AssignChannelBots,
  DeleteChannel,
  SendChannelMessage,
} as const;

export const ListChannels = systemQuery("stelis.ListChannels", z.object({}));

export const ReadChannel = systemQuery(
  "stelis.ReadChannel",
  z.object({
    channelId: z.string().min(1),
    after: z.string().min(1).optional().describe("Only messages after this message id."),
  }),
);

export const stelisQueries = { ListChannels, ReadChannel } as const;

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
  ...channelEvents,
  ...chatToolEvents,
  ...botSessionEvents,
  ...processManagerEvents,
  ...triggerEvents,
} as const;
