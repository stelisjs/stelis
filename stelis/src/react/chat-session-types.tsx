import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import type { SessionTypeView } from "../core/sessions/services/session-type-registry.js";
import {
  ChatBotSettings,
  type ChatBotSettingsView,
  type SavedSettings,
} from "./chat-bot-settings.js";
import type { ChatLabels } from "./chat.js";
import { useStelisClient } from "./provider.js";
import { Button } from "./ui/button.js";

export interface SessionTypeLabels {
  sessionTypes: string;
  sessionTypeSettingsHelp: string;
}

export const sessionTypeLabels: SessionTypeLabels = {
  sessionTypes: "Session types",
  sessionTypeSettingsHelp:
    "Choose how sessions of this type start. A saved change applies to the sessions started after it.",
};

export type ChatSessionType = Omit<SessionTypeView, "settings"> & {
  settings: ChatBotSettingsView;
};

export function useSessionTypes(open: boolean) {
  const client = useStelisClient();
  const [types, setTypes] = useState<readonly ChatSessionType[]>([]);
  useEffect(() => {
    if (!open) {
      return;
    }
    let current = true;
    requestJson<{ sessionTypes?: ChatSessionType[] }>(
      client.url,
      "/api/session-types",
    )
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

const CLAUDE_MARK = `data:image/svg+xml,${encodeURIComponent(
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"><path fill="#d97757" d="m19.6 66.5 19.7-11 .3-1-.3-.5h-1l-3.3-.2-11.2-.3L14 53l-9.5-.5-2.4-.5L0 49l.2-1.5 2-1.3 2.9.2 6.3.5 9.5.6 6.9.4L38 49.1h1.6l.2-.7-.5-.4-.4-.4L29 41l-10.6-7-5.6-4.1-3-2-1.5-2-.6-4.2 2.7-3 3.7.3.9.2 3.7 2.9 8 6.1L37 36l1.5 1.2.6-.4.1-.3-.7-1.1L33 25l-6-10.4-2.7-4.3-.7-2.6c-.3-1-.4-2-.4-3l3-4.2L28 0l4.2.6L33.8 2l2.6 6 4.1 9.3L47 29.9l2 3.8 1 3.4.3 1h.7v-.5l.5-7.2 1-8.7 1-11.2.3-3.2 1.6-3.8 3-2L61 2.6l2 2.9-.3 1.8-1.1 7.7L59 27.1l-1.5 8.2h.9l1-1.1 4.1-5.4 6.9-8.6 3-3.5L77 13l2.3-1.8h4.3l3.1 4.7-1.4 4.9-4.4 5.6-3.7 4.7-5.3 7.1-3.2 5.7.3.4h.7l12-2.6 6.4-1.1 7.6-1.3 3.5 1.6.4 1.6-1.4 3.4-8.2 2-9.6 2-14.3 3.3-.2.1.2.3 6.4.6 2.8.2h6.8l12.6 1 3.3 2 1.9 2.7-.3 2-5.1 2.6-6.8-1.6-16-3.8-5.4-1.3h-.8v.4l4.6 4.5 8.3 7.5L89 80.1l.5 2.4-1.3 2-1.4-.2-9.2-7-3.6-3-8-6.8h-.5v.7l1.8 2.7 9.8 14.7.5 4.5-.7 1.4-2.6 1-2.7-.6-5.8-8-6-9-4.7-8.2-.5.4-2.9 30.2-1.3 1.5-3 1.2-2.5-2-1.4-3 1.4-6.2 1.6-8 1.3-6.4 1.2-7.9.7-2.6v-.2H49L43 72l-9 12.3-7.2 7.6-1.7.7-3-1.5.3-2.8L24 86l10-12.8 6-7.9 4-4.6-.1-.5h-.3L17.2 77.4l-4.7.6-2-2 .2-3 1-1 8-5.5Z"/></svg>',
)}`;

export function ClaudeAvatar() {
  return (
    <span className="stelis-chat-avatar stelis-chat-claude" aria-hidden="true">
      <img src={CLAUDE_MARK} alt="" />
    </span>
  );
}

export function ChatSessionTypeList({
  types,
  onSelect,
}: {
  types: readonly ChatSessionType[];
  onSelect(type: string): void;
}) {
  return (
    <ul className="stelis-chat-session-types">
      {types.map((type) => (
        <li key={type.id}>
          <Button
            variant="ghost"
            type="button"
            className="stelis-chat-bot-row stelis-chat-run-row"
            onClick={() => onSelect(type.id)}
          >
            <ClaudeAvatar />
            <span className="stelis-chat-run-title">{type.id}</span>
          </Button>
        </li>
      ))}
    </ul>
  );
}

export function ChatSessionTypeSettings({
  type,
  labels,
  onBack,
  onClose,
  onSaved,
}: {
  type: ChatSessionType;
  labels: ChatLabels;
  onBack(): void;
  onClose(): void;
  onSaved(settings: ChatBotSettingsView): void;
}) {
  const client = useStelisClient();
  const save = (saved: SavedSettings) =>
    requestJson<ChatBotSettingsView>(
      client.url,
      `/api/session-types/${encodeURIComponent(type.id)}/settings`,
      { method: "PUT", body: JSON.stringify(saved) },
    );
  return (
    <ChatBotSettings
      bot={{ bot: type.id }}
      avatar={<ClaudeAvatar />}
      settings={type.settings}
      save={save}
      help={labels.sessionTypeSettingsHelp}
      labels={labels}
      onCancel={onBack}
      onClose={onClose}
      onSaved={onSaved}
    />
  );
}
