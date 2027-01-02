import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import { workflowProjection } from "../../workflows/projections/workflows.js";
import {
  endedStepLine,
  startedStepLine,
  stepLineEntries,
  type StepLine,
} from "../../runs/projections/step-line.js";
import {
  sessionFromRun,
  type ChatSession,
} from "../../runs/projections/run-session.js";
import {
  ExecuteCliCommand,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import {
  ChannelJoined,
  ChannelLeft,
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSessionReset,
  ChannelSystemMessagePosted,
  ChannelToolFinished,
  ChannelToolStarted,
  ChannelTopicSet,
  ThreadStatusSet,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  BotCreated,
  BotUpdated,
  RunFailed,
  RunStarted,
  RunSucceeded,
  type Forwarded,
  type Subscription,
  type ThreadOrigin,
} from "../../system/events/stelis-events.js";
import type { ChannelThread } from "./channel-fold.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../system/definitions/stelis-runs.js";
import type { Attachment } from "../definitions/attachment.js";
import type { BotInstance } from "../services/bot-registry.js";
import type { BotTrigger } from "../definitions/bot-trigger.js";
import { BOT_TRIGGER_EVENTS, reduceBotTriggers } from "./bot-triggers.js";
import { subscriptionsAfter } from "./channel-fold.js";

export interface ChatToolCall {
  name: string;
  input?: Record<string, unknown>;
  status: "running" | "done" | "failed";
  output?: string;
}

export interface ChatEntry {
  id: string;
  from: "user" | "bot" | "system" | "tool" | "step";
  /** The bot that wrote a "bot" entry or ran a "tool" one. */
  authorId?: string;
  text: string;
  /** A "new-session" entry marks where its conversation starts a new session for every bot. */
  notice?: "session-finished" | "new-session";
  /** What a bot or system message says, as data an app reads in place of the text. */
  data?: Record<string, unknown>;
  /** The bots a "user" entry mentions by name; absent when it mentions none. */
  mentions?: string[];
  attachments?: Attachment[];
  /** Localized system notice, rendered using the corresponding chat label. */
  status?: "failed";
  /** The bot session that wrote this entry; a bot message offers it for attaching or reopening. */
  runId?: string;
  /** The call a "tool" entry records; `text` is its one-line summary. */
  tool?: ChatToolCall;
  /** The command or session a "step" entry records, started under the chat's correlation id. */
  step?: StepLine;
  /** The message a "user" entry replies to. */
  replyTo?: string;
  /** The channel of the thread a "bot" entry opened or forwarded to; `text` is the thread's name. */
  thread?: string;
  /** A "bot" entry with `thread` that forwarded the user's messages to a thread already open. */
  forwards?: true;
  /** The workflow run a "bot" entry started; `text` is the name of its first thread. */
  workflowRun?: string;
  /** Where the user wrote a "user" entry that a bot forwarded to this thread. */
  forwarded?: Forwarded;
}

export type ChatBotInstance = BotInstance & {
  triggers: readonly BotTrigger[];
};

export interface ChatChannel {
  channelId: string;
  name: string;
  bots: Subscription[];
  public?: true;
  topic?: string;
  thread?: ChannelThread;
  lastMessagePosition?: number;
  lastMessageAt?: string;
}

export interface Chats {
  /** Each channel's entries, by channel id. */
  chats: Record<string, ChatEntry[]>;
  /** Every bot created or subscribed to a channel, in the order first seen. */
  bots: string[];
  /** Every channel that is not a direct message, in the order opened. */
  channels: ChatChannel[];
  /** Each bot's latest direct message. */
  direct: Record<string, string>;
  /** The channel of each bot session still running. */
  running: Record<string, string>;
  instances: Record<string, ChatBotInstance>;
  /** The sessions and step runs started under each correlation id, which a channel's id is. */
  sessions: Record<string, ChatSession[]>;
  /** The channel of each running step line, by the id of its command. */
  steps: Record<string, string>;
}

const emptyChats = (): Chats => ({
  chats: {},
  bots: [],
  channels: [],
  direct: {},
  running: {},
  instances: {},
  sessions: {},
  steps: {},
});

function chatMessage(
  event: Envelope,
): { channelId: string; entry: ChatEntry } | undefined {
  if (ChannelMessageReceived.is(event)) {
    const { channelId, messageId, replyTo, content, mentions, attachments } =
      event.payload;
    const { forwarded } = event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "user",
        text: content,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(attachments ? { attachments } : {}),
        ...(replyTo ? { replyTo } : {}),
        ...(forwarded ? { forwarded } : {}),
      },
    };
  }
  if (ChannelMessageSent.is(event)) {
    const { channelId, authorId, messageId, content } = event.payload;
    const { notice, attachments, data } = event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "bot",
        authorId,
        text: content,
        ...(notice ? { notice } : {}),
        ...(attachments ? { attachments } : {}),
        ...(data ? { data } : {}),
        ...(event.runId !== undefined ? { runId: event.runId } : {}),
      },
    };
  }
  if (ChannelSystemMessagePosted.is(event)) {
    const { channelId, messageId, content, data } = event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "system",
        text: content,
        ...(data ? { data } : {}),
      },
    };
  }
  return undefined;
}

const at = ({ timestamp }: Envelope) => new Date(timestamp).toISOString();

function withBot(state: Chats, bot: string): Chats {
  return state.bots.includes(bot)
    ? state
    : { ...state, bots: [...state.bots, bot] };
}

function withChannel(state: Chats, channel: ChatChannel): Chats {
  return {
    ...state,
    channels: state.channels.map((each) =>
      each.channelId === channel.channelId ? channel : each,
    ),
  };
}

function appendEntry(state: Chats, channelId: string, entry: ChatEntry): Chats {
  const entries = state.chats[channelId];
  return entries
    ? { ...state, chats: { ...state.chats, [channelId]: [...entries, entry] } }
    : state;
}

function withThreadEntry(
  state: Chats,
  id: string,
  {
    channelId,
    name,
    thread: { from, by, step },
  }: { channelId: string; name: string; thread: ThreadOrigin },
): Chats {
  const entry = { id, from: "bot" as const, authorId: by, text: name };
  if (step === undefined) {
    return appendEntry(state, from, { ...entry, thread: channelId });
  }
  const { workflowRunId } = step;
  return state.chats[from]?.some((each) => each.workflowRun === workflowRunId)
    ? state
    : appendEntry(state, from, { ...entry, workflowRun: workflowRunId });
}

function withForward(state: Chats, event: Envelope): Chats {
  if (!ChannelMessageReceived.is(event)) {
    return state;
  }
  const { channelId, forwarded } = event.payload;
  const before = state.chats[channelId] ?? [];
  if (
    forwarded === undefined ||
    before.length === 0 ||
    before.some((entry) => entry.forwarded?.last === forwarded.last)
  ) {
    return state;
  }
  const thread = state.channels.find((each) => each.channelId === channelId);
  return appendEntry(state, forwarded.channelId, {
    id: event.id,
    from: "bot",
    authorId: forwarded.by,
    text: thread?.name ?? channelId,
    thread: channelId,
    forwards: true,
  });
}

function finishTools(
  state: Chats,
  channelId: string,
  callId: string | undefined,
  result: Partial<ChatToolCall>,
): Chats {
  const entries = state.chats[channelId];
  if (!entries) {
    return state;
  }
  const finished = entries.map((entry) =>
    entry.tool?.status === "running" &&
    (callId === undefined || entry.id === callId)
      ? { ...entry, tool: { ...entry.tool, ...result } }
      : entry,
  );
  return { ...state, chats: { ...state.chats, [channelId]: finished } };
}

function toolResult(
  output: string | undefined,
  error: string | undefined,
): Partial<ChatToolCall> {
  if (error !== undefined) {
    return { status: "failed", output: error };
  }
  return output === undefined ? { status: "done" } : { status: "done", output };
}

function stepTag(event: Envelope, name: string): string | undefined {
  const tags =
    ExecuteCliCommand.is(event) || RunAgentSession.is(event)
      ? event.payload.tags
      : undefined;
  const value = tags?.[name];
  return typeof value === "string" ? value : undefined;
}

function startStep(state: Chats, event: Envelope, step: StepLine): Chats {
  const channelId = stepTag(event, "channelId") ?? event.correlationId;
  const appended = appendEntry(state, channelId, {
    id: step.id,
    from: "step",
    text: "",
    step,
  });
  return appended === state
    ? state
    : { ...appended, steps: { ...appended.steps, [step.id]: channelId } };
}

function endStep(state: Chats, event: Envelope, commandId: string): Chats {
  const channelId = state.steps[commandId];
  if (channelId === undefined) {
    return state;
  }
  const entries = state.chats[channelId];
  const entry = entries?.find(({ id, step }) => id === commandId && step);
  if (entries === undefined || entry?.step === undefined) {
    return state;
  }
  const step = endedStepLine(entry.step, event);
  const ended = entries.map((each) =>
    each === entry ? { ...entry, step } : each,
  );
  const { [commandId]: _, ...steps } = state.steps;
  return { ...state, chats: { ...state.chats, [channelId]: ended }, steps };
}

function withSession(state: Chats, event: Envelope): Chats {
  if (!RunStarted.is(event)) {
    return state;
  }
  const { runId, runType } = event.payload;
  const started = state.sessions[event.correlationId] ?? [];
  if (
    (runType !== BOT_SESSION_RUN_TYPE && runType !== STEP_RUN_TYPE) ||
    started.some((session) => session.runId === runId)
  ) {
    return state;
  }
  const steps = new Map<string, number>();
  for (const { commandId, step } of started) {
    if (commandId !== undefined && step !== undefined) {
      steps.set(commandId, step);
    }
  }
  const session = sessionFromRun(event.payload, steps);
  return {
    ...state,
    sessions: {
      ...state.sessions,
      [event.correlationId]: [...started, session],
    },
  };
}

function reduceChat(state: Chats, event: Envelope): Chats {
  if (ChannelOpened.is(event)) {
    const { channelId, name, bots, direct, topic } = event.payload;
    const subscribed = bots.reduce(
      (next, { bot }) => withBot(next, bot),
      state,
    );
    const chats = state.chats[channelId]
      ? state.chats
      : { ...state.chats, [channelId]: [] };
    if (direct) {
      const latest = { ...state.direct };
      for (const { bot } of bots) {
        latest[bot] = channelId;
      }
      return { ...subscribed, chats, direct: latest };
    }
    const listed = state.channels.find((each) => each.channelId === channelId);
    if (listed !== undefined) {
      return withChannel({ ...subscribed, chats }, { ...listed, name, bots });
    }
    const { thread } = event.payload;
    const channel: ChatChannel = {
      channelId,
      name,
      bots,
      ...(event.payload.public ? { public: true } : {}),
      ...(topic ? { topic } : {}),
      ...(thread
        ? {
            thread: { ...thread, status: "open" },
            lastMessageAt: at(event),
          }
        : {}),
    };
    const opened = { ...subscribed, chats };
    return {
      ...(thread === undefined
        ? opened
        : withThreadEntry(opened, event.id, { channelId, name, thread })),
      channels: [...state.channels, channel],
    };
  }
  if (ThreadStatusSet.is(event)) {
    const { channelId, status, summary } = event.payload;
    const channel = state.channels.find((each) => each.channelId === channelId);
    return channel?.thread === undefined
      ? state
      : withChannel(state, {
          ...channel,
          thread: {
            ...channel.thread,
            status,
            ...(summary === undefined ? {} : { summary }),
          },
        });
  }
  if (ChannelTopicSet.is(event)) {
    const { channelId, topic } = event.payload;
    const channel = state.channels.find((each) => each.channelId === channelId);
    return channel === undefined
      ? state
      : withChannel(state, { ...channel, topic });
  }
  if (ChannelJoined.is(event) || ChannelLeft.is(event)) {
    const { channelId, bot } = event.payload;
    const channel = state.channels.find((each) => each.channelId === channelId);
    if (channel === undefined) {
      return state;
    }
    return withChannel(ChannelJoined.is(event) ? withBot(state, bot) : state, {
      ...channel,
      bots: subscriptionsAfter(channel.bots, event.payload),
    });
  }
  if (BotCreated.is(event) || BotUpdated.is(event)) {
    const { id } = event.payload;
    const version = event.version ?? (state.instances[id]?.version ?? 0) + 1;
    const instance = {
      plugins: [],
      ...event.payload,
      id,
      version,
      triggers: state.instances[id]?.triggers ?? [],
    } as ChatBotInstance;
    return withBot(
      { ...state, instances: { ...state.instances, [id]: instance } },
      id,
    );
  }
  if (BOT_TRIGGER_EVENTS.some((type) => type.is(event))) {
    const { bot } = event.payload as { bot: string };
    const instance = state.instances[bot];
    if (instance === undefined) {
      return state;
    }
    const triggers = reduceBotTriggers(instance.triggers, event);
    return {
      ...state,
      instances: { ...state.instances, [bot]: { ...instance, triggers } },
    };
  }
  const message = chatMessage(event);
  if (message) {
    const appended = appendEntry(
      withForward(state, event),
      message.channelId,
      message.entry,
    );
    const channel = appended.channels.find(
      (each) => each.channelId === message.channelId,
    );
    return channel === undefined
      ? appended
      : withChannel(appended, {
          ...channel,
          lastMessagePosition: event.position,
          lastMessageAt: at(event),
        });
  }
  if (ChannelSessionReset.is(event)) {
    return appendEntry(state, event.payload.channelId, {
      id: event.id,
      from: "system",
      text: "",
      notice: "new-session",
    });
  }
  if (ChannelToolStarted.is(event)) {
    const { channelId, bot, callId, tool, summary, input } = event.payload;
    return appendEntry(state, channelId, {
      id: callId,
      from: "tool",
      authorId: bot,
      text: summary,
      tool: { name: tool, status: "running", ...(input ? { input } : {}) },
      ...(event.runId !== undefined ? { runId: event.runId } : {}),
    });
  }
  if (ChannelToolFinished.is(event)) {
    const { channelId, callId, output, error } = event.payload;
    return finishTools(state, channelId, callId, toolResult(output, error));
  }
  const step = startedStepLine(event);
  if (step !== undefined) {
    return startStep(state, event, step);
  }
  if (
    CommandHandled.is(event) ||
    CommandFailed.is(event) ||
    CommandRejected.is(event)
  ) {
    return endStep(state, event, event.payload.commandId);
  }
  if (RunStarted.is(event)) {
    const { runId, runType, tags } = event.payload;
    const next = withSession(state, event);
    if (runType !== BOT_SESSION_RUN_TYPE) {
      return next;
    }
    return {
      ...next,
      running: { ...next.running, [runId]: String(tags.channelId) },
    };
  }
  if (RunSucceeded.is(event) || RunFailed.is(event)) {
    const { runId } = event.payload;
    const channelId = state.running[runId];
    if (channelId === undefined) {
      return state;
    }
    const { [runId]: _, ...running } = state.running;
    const finished = finishTools({ ...state, running }, channelId, undefined, {
      status: "done",
    });
    return RunFailed.is(event)
      ? appendEntry(finished, channelId, {
          id: event.id,
          from: "system",
          text: "",
          status: "failed",
        })
      : finished;
  }
  return state;
}

/** Every channel's entries, bots and sessions, as `<Chat>` shows them. */
export const chatProjection = projection(
  [
    ChannelOpened,
    ChannelTopicSet,
    ThreadStatusSet,
    ChannelJoined,
    ChannelLeft,
    ChannelMessageReceived,
    ChannelMessageSent,
    ChannelSystemMessagePosted,
    ChannelSessionReset,
    ChannelToolStarted,
    ChannelToolFinished,
    BotCreated,
    BotUpdated,
    ...BOT_TRIGGER_EVENTS,
    RunStarted,
    RunSucceeded,
    RunFailed,
    ...stepLineEntries,
  ],
  { initial: emptyChats, reduce: reduceChat },
);

export const CHAT_SNAPSHOT = "stelis.chat";
export const WORKFLOWS_SNAPSHOT = "stelis.workflows";

/** What a UI that renders `<Chat>` spreads into its `snapshots` in the config. */
export const channelSnapshots = {
  [CHAT_SNAPSHOT]: chatProjection,
  [WORKFLOWS_SNAPSHOT]: workflowProjection,
};
