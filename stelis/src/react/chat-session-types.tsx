import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import type { SessionTypeView } from "../core/sessions/session-type-registry.js";
import {
  foldSessions,
  sessionsOfType,
  type SessionList,
  type SessionStatus,
  type SessionSummary,
} from "../core/sessions/session-list.js";
import { ChatBotSettings, type ChatBotSettingsView } from "./chat-bot-settings.js";
import { ChatCloseButton } from "./chat-header-buttons.js";
import { useRuns } from "./chat-session.js";
import type { ChatLabels } from "./chat.js";
import { useStelisClient } from "./provider.js";
import { SessionTerminal } from "./terminal.js";
import { Button } from "./ui/button.js";

export interface SessionTypeLabels {
  sessions: string;
  sessionTypeSettingsHelp: string;
  sessionWorking: string;
  sessionIdle: string;
  sessionEnded: string;
  sessionJustNow: string;
}

export const sessionTypeLabels: SessionTypeLabels = {
  sessions: "Sessions",
  sessionTypeSettingsHelp:
    "Choose how sessions of this type start. A saved change applies to the sessions started after it.",
  sessionWorking: "working",
  sessionIdle: "idle",
  sessionEnded: "ended",
  sessionJustNow: "now",
};

export type ChatSessionType = Omit<SessionTypeView, "settings"> & { settings: ChatBotSettingsView };

export type SessionSelection = { type: string } | { sessionId: string };

export function useSessionTypes(open: boolean) {
  const client = useStelisClient();
  const [types, setTypes] = useState<readonly ChatSessionType[]>([]);
  useEffect(() => {
    if (!open) {
      return;
    }
    let current = true;
    requestJson<{ sessionTypes?: ChatSessionType[] }>(client.url, "/api/session-types")
      .then(({ sessionTypes = [] }) => {
        if (current) {
          setTypes(sessionTypes);
        }
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [client, open]);
  return {
    types,
    saved: (id: string, settings: ChatBotSettingsView) =>
      setTypes((previous) =>
        previous.map((type) => (type.id === id ? { ...type, settings } : type)),
      ),
  };
}

const none: SessionList = new Map();

export function useSessionList(enabled: boolean): SessionList {
  const client = useStelisClient();
  const [list, setList] = useState(none);
  useEffect(() => {
    if (!enabled) {
      return;
    }
    let folded = 0;
    let current = none;
    return client.subscribe(({ events }) => {
      for (; folded < events.length; folded++) {
        current = foldSessions(current, events[folded]!);
      }
      setList(current);
    });
  }, [client, enabled]);
  return list;
}

function useMinuteClock(enabled: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!enabled) {
      return;
    }
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, [enabled]);
  return now;
}

export function sessionAge(createdAt: Date, now: number, labels: SessionTypeLabels): string {
  const minutes = Math.floor((now - createdAt.getTime()) / 60_000);
  if (minutes < 1) {
    return labels.sessionJustNow;
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
}

export function statusLabel(status: SessionStatus, labels: SessionTypeLabels): string {
  return {
    working: labels.sessionWorking,
    idle: labels.sessionIdle,
    ended: labels.sessionEnded,
  }[status];
}

export function ChatSessionsList({
  types,
  sessions,
  selected,
  labels,
  onSelect,
}: {
  types: readonly ChatSessionType[];
  sessions: SessionList;
  selected?: SessionSelection;
  labels: ChatLabels;
  onSelect(selection: SessionSelection): void;
}) {
  const now = useMinuteClock(types.length > 0);
  if (types.length === 0) {
    return null;
  }
  return (
    <section className="stelis-chat-sessions" aria-label={labels.sessions}>
      <header className="stelis-chat-header stelis-chat-list-header">
        <strong>{labels.sessions}</strong>
      </header>
      <div className="stelis-chat-session-types">
        {types.map((type) => (
          <div
            key={type.id}
            className="stelis-chat-session-type"
            role="group"
            aria-label={type.name}
          >
            <Button
              variant="ghost"
              type="button"
              className="stelis-chat-bot-row stelis-chat-session-type-row"
              aria-current={
                selected && "type" in selected && selected.type === type.id ? "true" : undefined
              }
              onClick={() => onSelect({ type: type.id })}
            >
              {type.name}
            </Button>
            {sessionsOfType(sessions, type.id).map((session) => (
              <Button
                key={session.sessionId}
                variant="ghost"
                type="button"
                className="stelis-chat-bot-row stelis-chat-session-row"
                aria-current={
                  selected && "sessionId" in selected && selected.sessionId === session.sessionId
                    ? "true"
                    : undefined
                }
                onClick={() => onSelect({ sessionId: session.sessionId })}
              >
                <span className="stelis-chat-bot-summary">
                  <strong>{session.title}</strong>
                  <span
                    className={
                      session.status === "working"
                        ? "stelis-chat-preview thinking"
                        : "stelis-chat-preview"
                    }
                  >
                    {statusLabel(session.status, labels)} ·{" "}
                    {sessionAge(session.createdAt, now, labels)}
                  </span>
                </span>
              </Button>
            ))}
          </div>
        ))}
      </div>
    </section>
  );
}

export function ChatSessionTypeSettings({
  type,
  labels,
  onClose,
  onSaved,
}: {
  type: ChatSessionType;
  labels: ChatLabels;
  onClose(): void;
  onSaved(settings: ChatBotSettingsView): void;
}) {
  return (
    <ChatBotSettings
      bot={{ bot: type.id, title: type.name }}
      settings={type.settings}
      path={`/api/session-types/${encodeURIComponent(type.id)}/settings`}
      help={labels.sessionTypeSettingsHelp}
      labels={labels}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}

export function ChatSessionTerminal({
  session,
  type,
  labels,
  onClose,
}: {
  session: SessionSummary;
  type?: ChatSessionType;
  labels: ChatLabels;
  onClose(): void;
}) {
  const client = useStelisClient();
  const runs = useRuns(true);
  const run = runs.get(session.runId);
  const live = run?.status === "running";
  const [error, setError] = useState<string>();
  const reopen = async () => {
    try {
      await requestJson(client.url, `/api/runs/${encodeURIComponent(session.runId)}/reopen`, {
        method: "POST",
        body: "{}",
      });
      setError(undefined);
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    }
  };
  return (
    <>
      <header className="stelis-chat-header stelis-chat-toolbar">
        <div className="stelis-chat-title">
          <strong>{session.title}</strong>
          <small role="status">
            <span
              className={`stelis-chat-dot${session.status === "working" ? " thinking" : ""}`}
              aria-hidden="true"
            />
            {type ? `${type.name} · ` : ""}
            {statusLabel(session.status, labels)}
          </small>
        </div>
        {!live && run?.reopenable ? (
          <Button variant="ghost" type="button" onClick={() => void reopen()}>
            {labels.reopenTerminal}
          </Button>
        ) : null}
        <ChatCloseButton label={labels.close} onClick={onClose} />
      </header>
      <div className="stelis-chat-session-terminal">
        {error !== undefined ? (
          <p className="stelis-chat-error" role="alert">
            {error}
          </p>
        ) : null}
        <SessionTerminal key={session.runId} runId={session.runId} running={live} />
      </div>
    </>
  );
}
