import { z } from "zod";
import { attachmentSchema } from "../../bots/definitions/attachment.js";
import { systemEvent } from "../../eventsourcing/definitions/event.js";
import { BOT_AVATAR_IDS } from "../../bots/definitions/bot-avatars.js";
import { BotTriggerOn } from "../../bots/definitions/bot-trigger.js";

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

/** A workflow, its parts and their stages as plain data, with the `info` each was given. */
export const WorkflowDescription = z.object({
  id: z.string(),
  info: inputObject.optional(),
  /** Set when the workflow, or a command it sends with the run's input, refuses an empty input. */
  needsInput: z.literal(true).optional(),
  /** The bot told about a stage that fails or whose session asks something. */
  supervisor: z.string().optional(),
  parts: z.array(
    z.object({
      id: z.string(),
      info: inputObject.optional(),
      /** The parts that are done before this one starts. */
      requires: z.array(z.string()),
      stages: z.array(
        z.object({
          stage: z.string(),
          command: z.string(),
          info: inputObject.optional(),
        }),
      ),
    }),
  ),
});
export type WorkflowDescription = z.infer<typeof WorkflowDescription>;

/** The workflow run whose step a thread is, the bot that works on it there, and the settings it has there in place of its own. */
export const ThreadStep = z.object({
  workflowRunId: z.string(),
  bot: z.string(),
  config: inputObject.optional(),
});
export type ThreadStep = z.infer<typeof ThreadStep>;

/** The channel a thread was opened from, the bot that opened it, and the workflow step it is for. */
export const ThreadOrigin = z.object({
  from: z.string(),
  by: z.string(),
  step: ThreadStep.optional(),
});
export type ThreadOrigin = z.infer<typeof ThreadOrigin>;

/**
 * Opens a channel, or sets the name and subscriptions of one already open. A `direct` channel is the
 * user's direct message with its one bot; a `public` one is open to every bot; one with `thread` is
 * a thread.
 */
export const ChannelOpened = systemEvent(
  "stelis.ChannelOpened",
  z.object({
    channelId: z.string(),
    name: z.string(),
    bots: z.array(Subscription),
    direct: z.literal(true).optional(),
    public: z.literal(true).optional(),
    topic: z.string().optional(),
    thread: ThreadOrigin.optional(),
  }),
);

export const ChannelTopicSet = systemEvent(
  "stelis.ChannelTopicSet",
  z.object({ channelId: z.string(), topic: z.string() }),
);

/** Subscribes the bot to the channel, or changes how it is notified there. */
export const ChannelJoined = systemEvent(
  "stelis.ChannelJoined",
  z.object({
    channelId: z.string(),
    bot: z.string(),
    notify: Subscription.shape.notify,
  }),
);

export const ChannelLeft = systemEvent(
  "stelis.ChannelLeft",
  z.object({ channelId: z.string(), bot: z.string() }),
);

const mentions = z.array(z.string());

export const Forwarded = z.object({
  /** The channel the user wrote the message in, and its id there. */
  channelId: z.string(),
  messageId: z.string(),
  by: z.string(),
  /** The last message of what was forwarded in one go, which notifies the thread's bots of all of it. */
  last: z.string(),
});
export type Forwarded = z.infer<typeof Forwarded>;

export const ChannelMessageReceived = systemEvent(
  "stelis.ChannelMessageReceived",
  z.object({
    channelId: z.string(),
    messageId: z.string(),
    /** The message this one replies to, which the chat quotes above it. */
    replyTo: z.string().optional(),
    content: z.string(),
    mentions,
    attachments: z.array(attachmentSchema).optional(),
    forwarded: Forwarded.optional(),
  }),
);

export const ChannelMessageSent = systemEvent(
  "stelis.ChannelMessageSent",
  z.object({
    channelId: z.string(),
    authorId: z.string(),
    messageId: z.string(),
    content: z.string(),
    mentions,
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
    done: z.literal(true).optional(),
    data: inputObject.optional(),
  }),
);

export const ChannelSystemMessagePosted = systemEvent(
  "stelis.ChannelSystemMessagePosted",
  z.object({
    channelId: z.string(),
    messageId: z.string(),
    content: z.string(),
    mentions,
    data: inputObject.optional(),
  }),
);

/** The next notification in the channel starts a new session for every bot in it. */
export const ChannelSessionReset = systemEvent(
  "stelis.ChannelSessionReset",
  z.object({ channelId: z.string() }),
);

export const ThreadStatus = z.enum(["open", "resolved"]);
export type ThreadStatus = z.infer<typeof ThreadStatus>;

/** Without `summary`, the thread keeps the one it has. */
export const ThreadStatusSet = systemEvent(
  "stelis.ThreadStatusSet",
  z.object({
    channelId: z.string(),
    status: ThreadStatus,
    summary: z.string().optional(),
  }),
);

export const channelEvents = {
  ChannelOpened,
  ChannelTopicSet,
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelSystemMessagePosted,
  ChannelSessionReset,
  ThreadStatusSet,
} as const;

export const CHANNEL_EVENT_TYPES: readonly string[] = Object.values(
  channelEvents,
).map((def) => def.name);

export const PlannedStage = z.object({
  part: z.string(),
  stage: z.string(),
  command: z.string(),
});
export type PlannedStage = z.infer<typeof PlannedStage>;

/** A part a run plans stages of, with the parts that are done before it starts. */
export const PlannedPart = z.object({
  id: z.string(),
  requires: z.array(z.string()),
  info: inputObject.optional(),
});
export type PlannedPart = z.infer<typeof PlannedPart>;

export const StageStatus = z.enum(["succeeded", "failed"]);
export type StageStatus = z.infer<typeof StageStatus>;

/** The stream of the runs of one workflow for one key. */
export const workflowStream = ({
  workflow,
  key,
}: {
  workflow: string;
  key: string;
}): string =>
  `stelis.workflow-${encodeURIComponent(workflow)}/${encodeURIComponent(key)}`;

const ofWorkflowKey = { stream: workflowStream };

export const WorkflowStarted = systemEvent(
  "stelis.WorkflowStarted",
  z.object({
    workflowRunId: z.string(),
    key: z.string(),
    title: z.string(),
    workflow: z.string(),
    parts: z.array(PlannedPart).min(1),
    stages: z.array(PlannedStage).min(1),
    input: inputObject,
    cwd: z.string().optional(),
    supervisor: z.string().optional(),
  }),
  ofWorkflowKey,
);

export const StageStarted = systemEvent(
  "stelis.StageStarted",
  z.object({
    workflowRunId: z.string(),
    workflow: z.string(),
    key: z.string(),
    part: z.string(),
    stage: z.string(),
    stepId: z.string(),
    command: z.string(),
    /** The bot that works on the step in a thread, whose channel id is the step's. */
    bot: z.string().optional(),
  }),
  ofWorkflowKey,
);

export const StageEnded = systemEvent(
  "stelis.StageEnded",
  z.object({
    workflowRunId: z.string(),
    workflow: z.string(),
    key: z.string(),
    part: z.string(),
    stage: z.string(),
    stepId: z.string(),
    status: StageStatus,
    reason: z.string().optional(),
    message: z.string().optional(),
    stopped: z.literal(true).optional(),
    /** The run goes on without the stage, which was not finished. */
    skipped: z.literal(true).optional(),
  }),
  ofWorkflowKey,
);

/** A message for a stage session that waits, which `commandId` resumes with it. */
export const StageAnswered = systemEvent(
  "stelis.StageAnswered",
  z.object({
    workflowRunId: z.string(),
    workflow: z.string(),
    key: z.string(),
    stepId: z.string(),
    runId: z.string(),
    commandId: z.string(),
    message: z.string(),
  }),
  ofWorkflowKey,
);

export const WorkflowEnded = systemEvent(
  "stelis.WorkflowEnded",
  z.object({
    workflowRunId: z.string(),
    workflow: z.string(),
    key: z.string(),
    status: StageStatus,
    stopped: z.literal(true).optional(),
  }),
  ofWorkflowKey,
);

export const workflowEvents = {
  WorkflowStarted,
  StageStarted,
  StageAnswered,
  StageEnded,
  WorkflowEnded,
} as const;

/** The `data` of the system message that tells a workflow's supervisor about a stage: its session `asked` something, the bot at work on it `stopped`, or the stage `failed`. */
export const StageAttention = z.strictObject({
  workflowRunId: z.string(),
  workflow: z.string(),
  key: z.string(),
  stage: z.string(),
  stepId: z.string(),
  status: z.enum(["asked", "stopped", "failed"]),
});
export type StageAttention = z.infer<typeof StageAttention>;

/** A bot session began a tool call; `summary` is the one-line form the chat shows. */
export const ChannelToolStarted = systemEvent(
  "stelis.ChannelToolStarted",
  z.object({
    channelId: z.string(),
    bot: z.string(),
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

const ofBot = { stream: ({ id }: { id: string }) => `bot:${id}` };

/** A bot made from a template; `folder` is the absolute path its sessions run in. */
export const BotCreated = systemEvent(
  "stelis.BotCreated",
  z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    template: z.string().min(1),
    config: z.record(z.string(), z.json()),
    prompt: z.string().optional(),
    avatar: z.enum(BOT_AVATAR_IDS).optional(),
    plugins: z.array(z.string()).optional(),
    folder: z.string().min(1).optional(),
  }),
  ofBot,
);

export const BotUpdated = systemEvent(
  "stelis.BotUpdated",
  BotCreated.schema,
  ofBot,
);

const botTriggerStream = ({ bot }: { bot: string }) => `bot-triggers:${bot}`;

/** Replaces the bot's trigger of that name, and resumes it when it was paused. */
export const BotTriggerSet = systemEvent(
  "stelis.BotTriggerSet",
  z.object({
    bot: z.string().min(1),
    name: z.string().min(1),
    on: BotTriggerOn,
    message: z.string().min(1),
    quiet: z.number().int().positive().optional(),
  }),
  { stream: botTriggerStream },
);

export const BotTriggerRemoved = systemEvent(
  "stelis.BotTriggerRemoved",
  z.object({ bot: z.string().min(1), name: z.string().min(1) }),
  { stream: botTriggerStream },
);

export const BotTriggerPaused = systemEvent(
  "stelis.BotTriggerPaused",
  z.object({ bot: z.string().min(1), name: z.string().min(1) }),
  { stream: botTriggerStream },
);

export const botTriggerEvents = {
  BotTriggerSet,
  BotTriggerRemoved,
  BotTriggerPaused,
} as const;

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
  BotCreated,
  BotUpdated,
  ...botTriggerEvents,
  ...runLifecycleEvents,
  StepExited,
  TerminalKeyPressed,
  ...commandEvents,
  ...machineEvents,
  ...channelEvents,
  ...channelToolEvents,
  ...workflowEvents,
  ...processManagerEvents,
  ...sessionEvents,
} as const;
