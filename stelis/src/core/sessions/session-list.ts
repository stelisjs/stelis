import type { Envelope } from "../events/event.js";
import {
  RunFailed,
  RunStarted,
  SessionTurnEnded,
  SessionTurnStarted,
  StepExited,
} from "../system/stelis-events.js";
import { sessionTagOf } from "./session-type.js";

export type SessionStatus = "working" | "idle" | "ended";

export interface SessionSummary {
  sessionId: string;
  type: string;
  title: string;
  createdAt: Date;
  runId: string;
  status: SessionStatus;
}

export type SessionList = ReadonlyMap<string, SessionSummary>;

/** Folds one entry into the sessions it changes; returns `list` itself when it changes none. */
export function foldSessions(list: SessionList, event: Envelope): SessionList {
  if (RunStarted.is(event)) {
    const tag = sessionTagOf(event.payload.tags);
    if (!tag) {
      return list;
    }
    const previous = list.get(tag.id);
    return replaced(list, {
      sessionId: tag.id,
      type: previous?.type ?? tag.type,
      title: tag.title,
      createdAt: previous?.createdAt ?? event.timestamp,
      runId: event.payload.runId,
      status: "working",
    });
  }
  const change = statusChange(event);
  if (!change) {
    return list;
  }
  const session = [...list.values()].find((summary) => summary.runId === change.runId);
  return session && session.status !== change.status
    ? replaced(list, { ...session, status: change.status })
    : list;
}

function statusChange(event: Envelope): { runId: string; status: SessionStatus } | undefined {
  if (SessionTurnStarted.is(event)) {
    return { runId: event.payload.runId, status: "working" };
  }
  if (SessionTurnEnded.is(event)) {
    return { runId: event.payload.runId, status: "idle" };
  }
  if (StepExited.is(event) || RunFailed.is(event)) {
    return { runId: event.payload.runId, status: "ended" };
  }
  return undefined;
}

function replaced(list: SessionList, session: SessionSummary): SessionList {
  return new Map(list).set(session.sessionId, session);
}

/** A type's sessions, newest first by when each session was created. */
export function sessionsOfType(list: SessionList, type: string): SessionSummary[] {
  return [...list.values()]
    .filter((session) => session.type === type)
    .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
}
