import { z } from "zod";
import { attachmentSchema } from "../../bots/definitions/attachment.js";
import {
  systemCommand,
  systemQuery,
  uiCommand,
} from "../../eventsourcing/definitions/command.js";
import { BOT_AVATAR_IDS } from "../../bots/definitions/bot-avatars.js";
import { BotTriggerFields } from "../../bots/definitions/bot-trigger.js";
import {
  StageStatus,
  Subscription,
  ThreadStatus,
  WorkflowDescription,
} from "../events/stelis-events.js";
import {
  SessionEnd,
  SessionOptions,
} from "../../sessions/definitions/session.js";

export const SendChannelMessage = systemCommand(
  "stelis.SendChannelMessage",
  z.object({
    channelId: z
      .string()
      .min(1)
      .optional()
      .describe("Defaults to the bot's direct message."),
    bot: z
      .string()
      .min(1)
      .optional()
      .describe("The bot whose direct message gets the message."),
    content: z.string(),
    replyTo: z
      .string()
      .min(1)
      .optional()
      .describe("The message of the channel this one replies to."),
    attachments: z.unknown().optional(),
  }),
);

export const SendBotReply = systemCommand(
  "stelis.SendBotReply",
  z.object({
    channelId: z.string().min(1),
    runId: z.string().min(1),
    content: z.string(),
    notice: z.literal("session-finished").optional(),
    attachments: z.array(attachmentSchema).optional(),
    done: z.literal(true).optional(),
  }),
);

export const PostBotMessage = systemCommand(
  "stelis.PostBotMessage",
  z.object({
    bot: z.string().min(1),
    content: z.string().min(1),
    channelId: z
      .string()
      .min(1)
      .optional()
      .describe("Defaults to the bot's direct message."),
    data: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        "What the message says, as data an app reads in place of the text.",
      ),
  }),
  { result: z.object({ channelId: z.string(), messageId: z.string() }) },
);

export const PostSystemMessage = systemCommand(
  "stelis.PostSystemMessage",
  z.object({
    channelId: z.string().min(1).optional(),
    bot: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The bot whose direct message gets the message, in place of `channelId`.",
      ),
    content: z.string().min(1),
    mentions: z
      .array(z.string().min(1))
      .optional()
      .describe("The bots the message notifies."),
    data: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        "What the message says, as data an app reads in place of the text.",
      ),
  }),
  { result: z.object({ channelId: z.string(), messageId: z.string() }) },
);

/** What a CLI command's process did: its exit code and the end of what it wrote, as text. */
export const StepExit = z.object({
  runId: z.string(),
  exitCode: z.number(),
  output: z.string(),
});
export type StepExit = z.infer<typeof StepExit>;

const runTags = z
  .record(z.string(), z.unknown())
  .optional()
  .describe("Recorded on the run's `stelis.RunStarted`.");

export const ExecuteCliCommand = systemCommand(
  "stelis.ExecuteCliCommand",
  z.object({
    command: z.string().min(1),
    cwd: z.string().optional(),
    tags: runTags,
    throws: z
      .boolean()
      .optional()
      .describe(
        "Fails the command with the end of its output when the process exits with anything but 0.",
      ),
  }),
  { result: StepExit },
);

/** Runs a session of the agent, which starts with that agent's entry in the config's `agents`: the call's lists add to it, and its other fields replace it. */
export const RunAgentSession = systemCommand(
  "stelis.RunAgentSession",
  z.object({
    agent: z.enum(["claude"]).describe("The agent that runs the session."),
    cwd: z.string().optional(),
    tags: runTags,
    prompt: z
      .string()
      .optional()
      .describe(
        "What the agent starts with; without it, the agent waits for a prompt.",
      ),
    tools: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Names of the commands and queries the session may call over MCP; each must be listed in `mcp.tools`, apart from `finishStage`.",
      ),
    resume: z.string().optional().describe("The session id to resume."),
    endOn: z
      .string()
      .optional()
      .describe(
        "The event or command type that ends the run; the agent's next turn end by default.",
      ),
    keepAlive: z
      .boolean()
      .optional()
      .describe(
        "Keeps the process for its terminal once the run ended; true by default.",
      ),
    ...SessionOptions.shape,
    pluginDirs: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "Plugin directories for `claude`; a relative path is from the app's root.",
      ),
    mcpConfig: z
      .array(z.string().min(1))
      .optional()
      .describe(
        "MCP config files for `claude` besides stelis's own server; a relative path is from the app's root.",
      ),
    allowedTools: z
      .array(z.string().min(1))
      .optional()
      .describe("Claude Code tools the session uses without asking."),
    settings: z
      .record(z.string(), z.json())
      .optional()
      .describe(
        "Claude Code settings for the session; objects merge with and lists add to the hooks, permissions and sandbox stelis gives it.",
      ),
    flags: z
      .array(z.string())
      .optional()
      .describe("Extra arguments for the agent's command line."),
  }),
  { result: SessionEnd },
);

const botFields = {
  name: z.string().trim().min(1),
  template: z.string().min(1),
  config: z.record(z.string(), z.json()).default({}),
  prompt: z.string().optional(),
  avatar: z.enum(BOT_AVATAR_IDS).optional(),
  plugins: z.array(z.string().min(1)).default([]),
  folder: z
    .string()
    .trim()
    .min(1)
    .optional()
    .describe(
      "The absolute path of an existing folder the bot's sessions run in.",
    ),
};

/** Without `folder`, the template's `folder` function gives the bot one. */
export const CreateBot = systemCommand(
  "stelis.CreateBot",
  z.strictObject(botFields),
);

/** Replaces the bot's name, settings, profile, plugins and folder. */
export const UpdateBot = systemCommand(
  "stelis.UpdateBot",
  z.strictObject({
    id: z.string().min(1),
    ...botFields,
    version: z.number().int().positive(),
  }),
);

/** Sent by a bot's session. */
export const WriteBotProfile = systemCommand(
  "stelis.WriteBotProfile",
  z.object({
    profile: z
      .string()
      .trim()
      .min(1)
      .describe(
        "The whole profile, which replaces the one before: instructions to yourself, in the second person.",
      ),
  }),
);

/** Sent by a bot's session; the trigger is that bot's. */
export const SetBotTrigger = systemCommand(
  "stelis.SetBotTrigger",
  z.strictObject(BotTriggerFields),
);

export const RemoveBotTrigger = systemCommand(
  "stelis.RemoveBotTrigger",
  z.strictObject({
    bot: z.string().min(1),
    name: z.string().min(1).describe("The name the trigger was set with."),
  }),
);

export const OpenChannel = systemCommand(
  "stelis.OpenChannel",
  z.object({ bot: z.string().min(1) }),
  {
    result: z.object({ channelId: z.string() }),
  },
);

export const MAX_CHANNEL_TOPIC = 8_000;

const channelTopic = z.string().trim().max(MAX_CHANNEL_TOPIC);

export const CreateChannel = systemCommand(
  "stelis.CreateChannel",
  z.object({
    channelId: z
      .string()
      .min(1)
      .optional()
      .describe(
        "An id the app chooses. A channel already open under it stays as it is.",
      ),
    name: z.string().trim().min(1),
    bots: z.array(Subscription),
    public: z
      .literal(true)
      .optional()
      .describe("Every bot may find, read and join it."),
    topic: channelTopic
      .optional()
      .describe(
        "What the channel is about, in plain text. Every bot that takes a turn in the channel is told.",
      ),
  }),
  {
    result: z.object({ channelId: z.string() }),
  },
);

export const SetChannelTopic = systemCommand(
  "stelis.SetChannelTopic",
  z.object({ channelId: z.string().min(1), topic: channelTopic.min(1) }),
  { result: z.object({ channelId: z.string() }) },
);

export const MAX_THREAD_NAME = 80;
export const MAX_THREAD_SUMMARY = 200;
export const MAX_FORWARDED = 8;

/** Opens a thread from the channel of the bot session that sends it. */
export const OpenThread = systemCommand(
  "stelis.OpenThread",
  z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(MAX_THREAD_NAME)
      .describe("What the thread is for, in a few words."),
    forward: z
      .array(z.string().min(1))
      .max(MAX_FORWARDED)
      .optional()
      .describe(
        "The ids of the messages in which the user asked for this work. The thread starts with them as the user wrote them, in the user's name.",
      ),
    message: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "Your own message, after the ones you forward: what the bots need to know that those do not say. A bot in the thread sees none of your other conversations, so without `forward` it is the work, in full.",
      ),
    bots: z
      .array(Subscription)
      .min(1)
      .describe(
        "The bots in the thread, yourself among them when the work is yours. `all` notifies the bot of the first message and of every message the user writes there; `mentions` only of a message that mentions it.",
      ),
  }),
  { result: z.object({ channelId: z.string() }) },
);

/** Copies the user's messages to a thread from the channel it was opened from, as the user's. */
export const ForwardMessages = systemCommand(
  "stelis.ForwardMessages",
  z.object({
    channelId: z.string().min(1).describe("The thread."),
    forward: z
      .array(z.string().min(1))
      .min(1)
      .max(MAX_FORWARDED)
      .describe("The ids of the user's messages."),
    message: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe(
        "Your own message, after the ones you forward: what the bots need to know that those do not say.",
      ),
  }),
  { result: z.object({ channelId: z.string() }) },
);

export const SetThreadStatus = systemCommand(
  "stelis.SetThreadStatus",
  z.object({
    channelId: z
      .string()
      .min(1)
      .optional()
      .describe("Defaults to the thread of the bot session that sends it."),
    status: ThreadStatus,
    summary: z
      .string()
      .trim()
      .min(1)
      .max(MAX_THREAD_SUMMARY)
      .optional()
      .describe("Where the work stands, in one line."),
  }),
  { result: z.object({ channelId: z.string() }) },
);

/** Subscribes the bot to the channel, changes how it is notified there, or with `off` takes it out. */
export const SetSubscription = systemCommand(
  "stelis.SetSubscription",
  z.object({
    channelId: z.string().min(1),
    bot: z.string().min(1),
    notify: z.enum([...Subscription.shape.notify.options, "off"]),
  }),
  { result: z.object({ channelId: z.string() }) },
);

export const StopChannel = systemCommand(
  "stelis.StopChannel",
  z.object({ channelId: z.string().min(1) }),
  { result: z.object({ stopped: z.boolean() }) },
);

export const ResetChannelSession = systemCommand(
  "stelis.ResetChannelSession",
  z.object({ channelId: z.string().min(1) }),
  { result: z.object({ reset: z.boolean() }) },
);

export const ReopenRun = systemCommand(
  "stelis.ReopenRun",
  z.object({ runId: z.string().min(1) }),
);

/** Reads the title Claude Code gave a session's conversation and records it when it changed. */
export const ReadSessionTitle = systemCommand(
  "stelis.ReadSessionTitle",
  z.object({ runId: z.string().min(1) }),
  { result: z.object({ title: z.string().optional() }) },
);

const workflowRunId = z.string().min(1);

/**
 * As the command of a workflow's stage: a bot works on the stage in a thread, which starts with the
 * user's messages `forward` and then `message`. The stage ends when the bot reports the work there as
 * finished.
 */
export const WorkInThread = systemCommand(
  "stelis.WorkInThread",
  z.object({
    from: z.string().min(1).describe("The channel the thread is opened from."),
    by: z.string().min(1).describe("The bot in whose name it is opened."),
    bot: z.string().min(1).describe("The bot that does the work."),
    name: OpenThread.schema.shape.name,
    forward: OpenThread.schema.shape.forward,
    message: z.string().trim().min(1),
    config: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Settings of the bot for this thread, in place of its own."),
    workflowRunId: workflowRunId
      .optional()
      .describe("Set by the workflow that sends it."),
  }),
  { result: z.object({ channelId: z.string() }) },
);

export const StartWorkflow = systemCommand(
  "stelis.StartWorkflow",
  z.object({
    workflow: z.string().min(1),
    key: z
      .string()
      .min(1)
      .optional()
      .describe(
        "What the run is for, such as a job; one key has one run at a time, and its next run takes over what the last one finished. Without it, the run's id.",
      ),
    title: z
      .string()
      .min(1)
      .optional()
      .describe("What the run is called. Without it, the workflow's name."),
    cwd: z
      .string()
      .min(1)
      .optional()
      .describe("The directory the run's stage sessions work in."),
    input: z.record(z.string(), z.unknown()).default({}),
    from: z
      .object({ part: z.string().min(1), stage: z.string().min(1) })
      .optional()
      .describe(
        "The stage the run starts at, once the parts its part requires are done and every stage before it in its part has succeeded for this key. Without it, every part from its first stage.",
      ),
  }),
  { result: z.object({ workflowRunId }) },
);

export const StopWorkflow = systemCommand(
  "stelis.StopWorkflow",
  z.object({ workflowRunId }),
  { result: z.object({ stopped: z.boolean() }) },
);

export const AdvanceWorkflow = systemCommand(
  "stelis.AdvanceWorkflow",
  z.discriminatedUnion("cause", [
    z.object({ cause: z.literal("started"), workflowRunId }),
    z.object({
      cause: z.literal("command"),
      commandId: z.string().min(1),
      status: StageStatus,
      reason: z.string().optional(),
      message: z.string().optional(),
    }),
    z.object({ cause: z.literal("stop"), workflowRunId }),
    z.object({
      cause: z.literal("asked"),
      workflowRunId,
      runId: z.string().min(1),
      message: z.string().optional(),
    }),
    z.object({
      cause: z.literal("answered"),
      workflowRunId,
      stepId: z.string().min(1),
      message: z.string().min(1),
    }),
    z.object({
      cause: z.literal("reported"),
      workflowRunId,
      stepId: z.string().min(1),
      message: z.string(),
    }),
    z.object({
      cause: z.literal("skipped"),
      workflowRunId,
      stepId: z.string().min(1),
      message: z.string().optional(),
    }),
    z.object({ cause: z.literal("resumed"), workflowRunId }),
  ]),
  { result: z.object({ stopped: z.boolean() }) },
);

/** Sent by a stage session once the work of its stage is finished. */
export const FinishStage = systemCommand(
  "stelis.FinishStage",
  z.object({
    message: z
      .string()
      .optional()
      .describe("What was done, in a sentence or two."),
  }),
);

/** Resumes a stage session that waits with a message, as a reply typed in its terminal does. */
export const AnswerStage = systemCommand(
  "stelis.AnswerStage",
  z.object({
    workflowRunId,
    stepId: z
      .string()
      .min(1)
      .describe("The step to answer, as the message about it names it."),
    message: z.string().min(1),
  }),
);

export const SkipStage = systemCommand(
  "stelis.SkipStage",
  z.object({
    workflowRunId,
    stepId: z
      .string()
      .min(1)
      .describe("The step to go on without, as the message about it names it."),
    message: z
      .string()
      .trim()
      .min(1)
      .optional()
      .describe("Why it is left out. The next stage is told."),
  }),
);

export const ChatView = z.discriminatedUnion("screen", [
  z.object({
    screen: z.literal("chat"),
    /** The bot's direct message, or with `settings` the bot's settings. */
    bot: z.string().min(1).optional(),
    /** The channel's conversation, which the bot's settings return to. */
    channel: z.string().min(1).optional(),
    /** The bot's settings instead of its conversation. */
    settings: z.boolean().optional(),
    newBot: z.boolean().optional(),
    newChannel: z.boolean().optional(),
  }),
  z.object({
    screen: z.literal("workflows"),
    /** The workflow whose runs are listed. */
    workflow: z.string().min(1).optional(),
    /** The key of the run shown in place of the list. */
    run: z.string().min(1).optional(),
  }),
  z.object({
    screen: z.literal("settings"),
    section: z.enum(["plugins", "chat"]).optional(),
    plugin: z.string().min(1).optional(),
  }),
]);
export type ChatView = z.infer<typeof ChatView>;

/** Opens the `Chat` widget on the view, as clicking through to it does. */
export const ShowChat = uiCommand("stelis.ShowChat", ChatView);

export const CloseChat = uiCommand("stelis.CloseChat", z.object({}));

/** A channel in a window of the `Chat` widget's dock. */
export const ChatPlace = z.object({ channel: z.string().min(1) });
export type ChatPlace = z.infer<typeof ChatPlace>;

/** Opens the place's window in the dock, or minimizes it to a bubble beside the windows. */
export const OpenChatWindow = uiCommand(
  "stelis.OpenChatWindow",
  z.object({
    channel: z.string().min(1),
    minimized: z.boolean().optional(),
  }),
);

/** Opens the window of a direct message once for the message `id`, which a bot wrote there about a workflow. */
export const ShowChatAttention = uiCommand(
  "stelis.ShowChatAttention",
  z.object({
    channel: z.string().min(1),
    id: z.string().min(1),
  }),
);

/** Minimizes the place's window when it is open in the dock. */
export const MinimizeChatWindow = uiCommand(
  "stelis.MinimizeChatWindow",
  ChatPlace,
);

export const CloseChatWindow = uiCommand("stelis.CloseChatWindow", ChatPlace);

export const stelisCommands = {
  SendChannelMessage,
  SendBotReply,
  PostBotMessage,
  PostSystemMessage,
  ExecuteCliCommand,
  RunAgentSession,
  CreateBot,
  UpdateBot,
  WriteBotProfile,
  SetBotTrigger,
  RemoveBotTrigger,
  OpenChannel,
  CreateChannel,
  SetChannelTopic,
  OpenThread,
  ForwardMessages,
  SetThreadStatus,
  SetSubscription,
  StopChannel,
  ResetChannelSession,
  ReopenRun,
  ReadSessionTitle,
  StartWorkflow,
  StopWorkflow,
  FinishStage,
  AnswerStage,
  SkipStage,
  WorkInThread,
  AdvanceWorkflow,
} as const;

export const ListBots = systemQuery("stelis.ListBots", z.object({}));

/** The events the bot may set a trigger on, and the triggers it has set. */
export const ListBotTriggers = systemQuery(
  "stelis.ListBotTriggers",
  z.object({ bot: z.string().min(1) }),
);

export const ListBotTemplates = systemQuery(
  "stelis.ListBotTemplates",
  z.object({}),
);

/** The command a bot would start its sessions with; nothing is saved. */
export const PreviewBot = systemQuery("stelis.PreviewBot", CreateBot.schema);

export const ListChannels = systemQuery(
  "stelis.ListChannels",
  z.object({ bot: z.string().min(1).optional() }),
);

export const ReadChannel = systemQuery(
  "stelis.ReadChannel",
  z.object({
    channelId: z.string().min(1),
    after: z
      .string()
      .min(1)
      .optional()
      .describe("Only messages after this message id."),
    authorId: z
      .string()
      .min(1)
      .optional()
      .describe('Only messages by this author: "user", "system" or a bot id.'),
  }),
);

export const ListRuns = systemQuery(
  "stelis.ListRuns",
  z.object({
    type: z.string().min(1).optional().describe("Only runs of this run type."),
  }),
);

export const ReadRun = systemQuery(
  "stelis.ReadRun",
  z.object({ runId: z.string().min(1) }),
);

export const ReadRunLogs = systemQuery(
  "stelis.ReadRunLogs",
  z.object({ runId: z.string().min(1) }),
);

const logCursor = z
  .string()
  .regex(/^[0-9]+$/, { abort: true })
  .refine(
    (value) => BigInt(value) <= 9223372036854775807n,
    "Log cursors are 64-bit.",
  );

export const ReadLogEntries = systemQuery(
  "stelis.ReadLogEntries",
  z
    .object({
      before: logCursor.optional(),
      after: logCursor.optional(),
      runIds: z.array(z.string().min(1)).optional(),
    })
    .refine(
      (value) => value.before === undefined || value.after === undefined,
      {
        message: "Use one cursor, before or after.",
      },
    ),
);

export const ListProcessManagers = systemQuery(
  "stelis.ListProcessManagers",
  z.object({}),
);

export const ListInFlightCommands = systemQuery(
  "stelis.ListInFlightCommands",
  z.object({}),
);

export const ListMachines = systemQuery("stelis.ListMachines", z.object({}));

export const ListPlugins = systemQuery("stelis.ListPlugins", z.object({}));

export const ReadPluginOptions = systemQuery(
  "stelis.ReadPluginOptions",
  z.object({
    plugin: z.string().min(1).optional(),
    source: z.string().min(1),
  }),
);

export const ReadRegistry = systemQuery("stelis.ReadRegistry", z.object({}));

/** Answered by the project's handler for each API request; a request with no role is refused. */
export const ReadUserRole = systemQuery(
  "stelis.ReadUserRole",
  z.object({ url: z.string(), headers: z.record(z.string(), z.string()) }),
  { result: z.object({ role: z.string().optional() }) },
);

export const ListWorkflows = systemQuery("stelis.ListWorkflows", z.object({}), {
  result: z.object({ workflows: z.array(WorkflowDescription) }),
});

export const stelisQueries = {
  ListBots,
  ListBotTriggers,
  ListWorkflows,
  ListBotTemplates,
  PreviewBot,
  ListChannels,
  ReadChannel,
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
  ReadUserRole,
} as const;
