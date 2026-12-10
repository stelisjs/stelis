import type { Envelope } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  sessionTagOf,
  type SessionTag,
} from "../../sessions/definitions/session.js";
import {
  ExecuteCliCommand,
  RunAgentSession,
} from "../../system/commands/stelis-commands.js";
import {
  RunStarted,
  SessionTitled,
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../../system/events/stelis-events.js";

export type RunListCommand =
  | typeof RunAgentSession.name
  | typeof ExecuteCliCommand.name;

/** `idle` is an agent session whose turn has ended while its process lives on. */
export type RunListStatus = "inProgress" | "idle" | "exited";

/** A run that `stelis.RunAgentSession` or `stelis.ExecuteCliCommand` started. */
export interface RunSummary {
  runId: string;
  command: RunListCommand;
  /** The model and effort of an agent session; the command line of a CLI command. */
  detail: string;
  /** The title Claude Code gave an agent session's conversation. */
  title?: string;
  commandId?: string;
  /** The correlation id of the run, which the command that started it shares. */
  correlationId: string;
  /** ISO timestamp. */
  startedAt: string;
  status: RunListStatus;
}

export type RunList = Readonly<Record<string, RunSummary>>;

/** Folds one entry into the list; returns `list` itself when the entry changes no listed run. */
export function foldRuns(list: RunList, entry: Envelope): RunList {
  if (SessionTurnStarted.is(entry)) {
    return withStatus(list, entry.payload.runId, "inProgress");
  }
  if (SessionTurnEnded.is(entry)) {
    return withStatus(list, entry.payload.runId, "idle");
  }
  if (StepExited.is(entry)) {
    return withStatus(list, entry.payload.runId, "exited");
  }
  if (SessionTitled.is(entry)) {
    const { runId, title } = entry.payload;
    const run = list[runId];
    return run === undefined || run.title === title
      ? list
      : { ...list, [runId]: { ...run, title } };
  }
  if (!RunStarted.is(entry)) {
    return list;
  }
  const { runId, tags } = entry.payload;
  const command = tags["handler"];
  const detail = runDetail(command, tags);
  if (typeof detail !== "string") {
    return list;
  }
  const run: RunSummary = {
    runId,
    command: command as RunListCommand,
    detail,
    correlationId: entry.correlationId,
    startedAt: entry.timestamp.toISOString(),
    status: "inProgress",
  };
  if (typeof tags["commandId"] === "string") {
    run.commandId = tags["commandId"];
  }
  return { ...list, [runId]: run };
}

function withStatus(
  list: RunList,
  runId: string,
  status: RunListStatus,
): RunList {
  const run = list[runId];
  return run === undefined || run.status === status
    ? list
    : { ...list, [runId]: { ...run, status } };
}

function runDetail(command: unknown, tags: Record<string, unknown>): unknown {
  if (command === RunAgentSession.name) {
    return sessionDetail(sessionTagOf(tags));
  }
  if (command === ExecuteCliCommand.name) {
    return tags["command"];
  }
  return undefined;
}

function sessionDetail(session: SessionTag | undefined): string | undefined {
  return session && [session.model, session.effort].filter(Boolean).join(" · ");
}

/** Every listed run, the latest started first. */
export function newestRuns(list: RunList): RunSummary[] {
  return Object.values(list).sort((a, b) =>
    b.startedAt.localeCompare(a.startedAt),
  );
}

/** The runs `<Chat>` lists. */
export const runProjection = projection(
  [RunStarted, SessionTurnStarted, SessionTurnEnded, StepExited, SessionTitled],
  { initial: (): RunList => ({}), reduce: foldRuns },
);
