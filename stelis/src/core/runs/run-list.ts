import type { Envelope } from "../events/event.js";
import { sessionTagOf, type SessionTag } from "../sessions/session-type.js";
import { ExecuteCliCommand, RunAgentSession, RunStarted } from "../system/stelis-events.js";

export type RunListCommand = typeof RunAgentSession.name | typeof ExecuteCliCommand.name;

/** A run that `stelis.RunAgentSession` or `stelis.ExecuteCliCommand` started. */
export interface RunSummary {
  runId: string;
  command: RunListCommand;
  /** The session type, model and effort of an agent session; the command line of a CLI command. */
  detail: string;
  commandId?: string;
  startedAt: Date;
}

export type RunList = ReadonlyMap<string, RunSummary>;

/** Folds one entry into the list; returns `list` itself when the entry starts no listed run. */
export function foldRuns(list: RunList, entry: Envelope): RunList {
  if (!RunStarted.is(entry)) {
    return list;
  }
  const { runId, tags } = entry.payload;
  const command = tags["handler"];
  const detail =
    command === RunAgentSession.name
      ? sessionDetail(sessionTagOf(tags))
      : command === ExecuteCliCommand.name
        ? tags["command"]
        : undefined;
  if (typeof detail !== "string") {
    return list;
  }
  return new Map(list).set(runId, {
    runId,
    command: command as RunListCommand,
    detail,
    commandId: typeof tags["commandId"] === "string" ? tags["commandId"] : undefined,
    startedAt: entry.timestamp,
  });
}

function sessionDetail(session: SessionTag | undefined): string | undefined {
  return session && [session.type, session.model, session.effort].filter(Boolean).join(" · ");
}

/** Every listed run, the latest started first. */
export function newestRuns(list: RunList): RunSummary[] {
  return [...list.values()].sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime());
}
