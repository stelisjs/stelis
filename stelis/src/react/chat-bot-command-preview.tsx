import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { DynamicBotPreview } from "../bots/dynamic-bot-preview.js";

export function useBotCommandPreview(input: Record<string, unknown> | null, labels: ChatLabels) {
  const client = useStelisClient();
  const body = input === null ? null : JSON.stringify(input);
  const [snapshot, setSnapshot] = useState<{
    body: string;
    result?: DynamicBotPreview;
    error?: string;
  }>();
  useEffect(() => {
    if (body === null) return;
    let current = true;
    const timer = setTimeout(() => {
      void requestJson<DynamicBotPreview>(client.url, "/api/bots/preview", { method: "POST", body })
        .then((result) => {
          if (current) setSnapshot({ body, result });
        })
        .catch((error: unknown) => {
          if (current)
            setSnapshot({
              body,
              error: error instanceof Error ? error.message : labels.commandPreviewFailed,
            });
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [body, client, labels.commandPreviewFailed]);
  const pending = body !== null && snapshot?.body !== body;
  const status = body === null ? labels.checkBotSettings : pending ? labels.updatingCommands : "";
  const result = snapshot?.result;
  const configKeys =
    input?.config && typeof input.config === "object" ? Object.keys(input.config) : [];
  const stateNames = [...new Set([...configKeys, ...(result?.stateVariables ?? [])])].filter(
    (name) => result?.stateVariables.includes(name),
  );
  return { pending, status, result, stateNames, error: snapshot?.error, invalid: body === null };
}

export function ChatBotCommandPreview({
  preview,
  labels,
  showReopenedSession,
}: {
  preview: ReturnType<typeof useBotCommandPreview>;
  labels: ChatLabels;
  showReopenedSession: boolean;
}) {
  const { pending, status, result, error, invalid } = preview;
  return (
    <div className="stelis-chat-command-preview" aria-busy={pending || invalid}>
      <header>
        <h3>{labels.botReference}</h3>
        <span className="stelis-chat-preview-status" role="status">
          {status}
        </span>
      </header>
      {error ? (
        <p className="stelis-chat-config-error" role="status">
          {error}
        </p>
      ) : result === undefined ? (
        <p>{labels.updatingCommands}</p>
      ) : (
        <>
          <section aria-label={labels.commandPreview}>
            <h4>{labels.newSessionCommand}</h4>
            <pre aria-label={labels.newSessionCommand}>
              <span className="stelis-chat-command-prompt" aria-hidden="true">
                {">"}
              </span>
              <code>{result.newSession}</code>
            </pre>
            {showReopenedSession && (
              <>
                <h4>{labels.reopenedSessionCommand}</h4>
                {result.reopenSession === null ? (
                  <p>{labels.noReopenCommand}</p>
                ) : (
                  <pre aria-label={labels.reopenedSessionCommand}>
                    <span className="stelis-chat-command-prompt" aria-hidden="true">
                      {">"}
                    </span>
                    <code>{result.reopenSession}</code>
                  </pre>
                )}
              </>
            )}
            <p className="stelis-chat-command-note">{labels.commandPreviewHelp}</p>
            {result.cwd && (
              <p>
                {labels.commandDirectory}: <code>{result.cwd}</code>
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
