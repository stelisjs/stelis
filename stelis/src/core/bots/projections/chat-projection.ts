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
  ChannelMessageReceived,
  ChannelMessageSent,
  ChannelOpened,
  ChannelSessionReset,
  ChannelSystemMessagePosted,
  ChannelToolFinished,
  ChannelToolStarted,
  CommandFailed,
  CommandHandled,
  CommandRejected,
  DynamicBotCreated,
  DynamicBotUpdated,
  RunFailed,
  RunStarted,
  RunSucceeded,
  ThreadDirectorySet,
  type Subscription,
} from "../../system/events/stelis-events.js";
import {
  BOT_SESSION_RUN_TYPE,
  STEP_RUN_TYPE,
} from "../../system/definitions/stelis-runs.js";
import type { Attachment } from "../definitions/attachment.js";
import type { DynamicBotInstance } from "../services/dynamic-bot-registry.js";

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
  /** What a system message says, as data an app reads in place of the text. */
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
  /** The message whose thread this entry is in. */
  threadId?: string;
}

export interface ChatChannel {
  channelId: string;
  name: string;
  bots: Subscription[];
}

export interface Chats {
  /** Each channel's entries, by channel id. */
  chats: Record<string, ChatEntry[]>;
  /** Every bot subscribed to a channel or created, in the order first seen. */
  bots: string[];
  /** Every channel that is not a direct message, in the order opened. */
  channels: ChatChannel[];
  /** Each bot's latest direct message. */
  direct: Record<string, string>;
  /** The channel of each bot session still running. */
  running: Record<string, string>;
  /** The thread each running bot session answers, for those that answer one. */
  threadRuns: Record<string, string>;
  instances: Record<string, DynamicBotInstance>;
  /** The sessions and step runs started under each correlation id, which a channel's id is. */
  sessions: Record<string, ChatSession[]>;
  /** The channel of each running step line, by the id of its command. */
  steps: Record<string, string>;
  /** The directory each conversation's bots work in, by thread id, or by channel id for its top-level messages and the threads without one. */
  directories: Record<string, string>;
}

const emptyChats = (): Chats => ({
  chats: {},
  bots: [],
  channels: [],
  direct: {},
  running: {},
  threadRuns: {},
  instances: {},
  sessions: {},
  steps: {},
  directories: {},
});

function chatMessage(
  event: Envelope,
): { channelId: string; entry: ChatEntry } | undefined {
  if (ChannelMessageReceived.is(event)) {
    const { channelId, messageId, threadId, content, mentions, attachments } =
      event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "user",
        text: content,
        ...(mentions.length > 0 ? { mentions } : {}),
        ...(attachments ? { attachments } : {}),
        ...(threadId ? { threadId } : {}),
      },
    };
  }
  if (ChannelMessageSent.is(event)) {
    const { channelId, authorId, messageId, threadId, content } = event.payload;
    const { notice, attachments } = event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "bot",
        authorId,
        text: content,
        ...(notice ? { notice } : {}),
        ...(attachments ? { attachments } : {}),
        ...(event.runId !== undefined ? { runId: event.runId } : {}),
        ...(threadId ? { threadId } : {}),
      },
    };
  }
  if (ChannelSystemMessagePosted.is(event)) {
    const { channelId, messageId, threadId, content, data } = event.payload;
    return {
      channelId,
      entry: {
        id: messageId,
        from: "system",
        text: content,
        ...(data ? { data } : {}),
        ...(threadId ? { threadId } : {}),
      },
    };
  }
  return undefined;
}

function withBot(state: Chats, bot: string): Chats {
  return state.bots.includes(bot)
    ? state
    : { ...state, bots: [...state.bots, bot] };
}

function appendEntry(state: Chats, channelId: string, entry: ChatEntry): Chats {
  const entries = state.chats[channelId];
  return entries
    ? { ...state, chats: { ...state.chats, [channelId]: [...entries, entry] } }
    : state;
}

function finishTools(
  state: Chats,
  channelId: string,
  callId: string | undefined,
  result: Partial<ChatToolCall>,
  threadId?: string,
): Chats {
  const entries = state.chats[channelId];
  if (!entries) {
    return state;
  }
  const finished = entries.map((entry) =>
    entry.tool?.status === "running" &&
    (callId === undefined ? entry.threadId === threadId : entry.id === callId)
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
  const caller = state.chats[channelId]?.findLast(
    (entry) => entry.tool?.status === "running",
  );
  const threadId = stepTag(event, "threadId") ?? caller?.threadId;
  const appended = appendEntry(state, channelId, {
    id: step.id,
    from: "step",
    text: "",
    step,
    ...(threadId ? { threadId } : {}),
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
    const { channelId, name, bots, direct } = event.payload;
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
    const channel = { channelId, name, bots };
    const listed = state.channels.some((each) => each.channelId === channelId);
    return {
      ...subscribed,
      chats,
      channels: listed
        ? state.channels.map((each) =>
            each.channelId === channelId ? channel : each,
          )
        : [...state.channels, channel],
    };
  }
  if (DynamicBotCreated.is(event) || DynamicBotUpdated.is(event)) {
    const { id } = event.payload;
    const version = event.version ?? (state.instances[id]?.version ?? 0) + 1;
    const instance = {
      plugins: [],
      ...event.payload,
      id,
      version,
    } as DynamicBotInstance;
    return withBot(
      { ...state, instances: { ...state.instances, [id]: instance } },
      id,
    );
  }
  const message = chatMessage(event);
  if (message) {
    return appendEntry(state, message.channelId, message.entry);
  }
  if (ThreadDirectorySet.is(event)) {
    const { channelId, threadId, cwd } = event.payload;
    return {
      ...state,
      directories: { ...state.directories, [threadId ?? channelId]: cwd },
    };
  }
  if (ChannelSessionReset.is(event)) {
    const { channelId, threadId } = event.payload;
    return appendEntry(state, channelId, {
      id: event.id,
      from: "system",
      text: "",
      notice: "new-session",
      ...(threadId ? { threadId } : {}),
    });
  }
  if (ChannelToolStarted.is(event)) {
    const { channelId, bot, threadId, callId, tool, summary, input } =
      event.payload;
    return appendEntry(state, channelId, {
      id: callId,
      from: "tool",
      authorId: bot,
      text: summary,
      tool: { name: tool, status: "running", ...(input ? { input } : {}) },
      ...(event.runId !== undefined ? { runId: event.runId } : {}),
      ...(threadId ? { threadId } : {}),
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
    const threadId = tags.threadId;
    return {
      ...next,
      running: { ...next.running, [runId]: String(tags.channelId) },
      ...(typeof threadId === "string"
        ? { threadRuns: { ...next.threadRuns, [runId]: threadId } }
        : {}),
    };
  }
  if (RunSucceeded.is(event) || RunFailed.is(event)) {
    const { runId } = event.payload;
    const channelId = state.running[runId];
    if (channelId === undefined) {
      return state;
    }
    const threadId = state.threadRuns[runId];
    const { [runId]: _, ...running } = state.running;
    const { [runId]: __, ...threadRuns } = state.threadRuns;
    const finished = finishTools(
      { ...state, running, threadRuns },
      channelId,
      undefined,
      { status: "done" },
      threadId,
    );
    return RunFailed.is(event)
      ? appendEntry(finished, channelId, {
          id: event.id,
          from: "system",
          text: "",
          status: "failed",
          ...(threadId ? { threadId } : {}),
        })
      : finished;
  }
  return state;
}

/** Every channel's entries, bots and sessions, as `<Chat>` shows them. */
export const chatProjection = projection(
  [
    ChannelOpened,
    ChannelMessageReceived,
    ChannelMessageSent,
    ChannelSystemMessagePosted,
    ChannelSessionReset,
    ThreadDirectorySet,
    ChannelToolStarted,
    ChannelToolFinished,
    DynamicBotCreated,
    DynamicBotUpdated,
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
