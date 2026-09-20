import { useEffect, useState } from "react";
import { requestJson } from "../client/http.js";
import { useStelisClient } from "./provider.js";
import type { ChatLabels } from "./chat.js";
import type { DynamicBotPreview } from "../bots/dynamic-bot-preview.js";
import { useHoverPopover } from "./chat-hover-popover.js";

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
}: {
  preview: ReturnType<typeof useBotCommandPreview>;
  labels: ChatLabels;
}) {
  const popover = useHoverPopover();
  const { pending, status, result, error, invalid } = preview;
  const [before, after] = labels.commandPreviewHelp.split("{command}");
  return (
    <div className="stelis-chat-command-note">
      {before}
      <span className="stelis-chat-command-popover" {...popover.wrapper}>
        <button
          type="button"
          className="stelis-chat-command-link"
          aria-expanded={popover.open}
          {...popover.trigger}
        >
          {labels.commandPreviewLink}
        </button>
        {popover.open && (
          <span
            id={popover.id}
            role="tooltip"
            className="stelis-chat-command-preview"
            aria-label={labels.commandPreview}
            aria-busy={pending || invalid}
          >
            {error ? (
              <span className="stelis-chat-config-error">{error}</span>
            ) : result === undefined ? (
              <span>{labels.updatingCommands}</span>
            ) : (
              <>
                <strong>{labels.newSessionCommand}</strong>
                <pre aria-label={labels.newSessionCommand}>
                  <span className="stelis-chat-command-prompt" aria-hidden="true">
                    {">"}
                  </span>
                  <code>{result.newSession}</code>
                </pre>
                <strong>{labels.reopenedSessionCommand}</strong>
                {result.reopenSession === null ? (
                  <span>{labels.noReopenCommand}</span>
                ) : (
                  <pre aria-label={labels.reopenedSessionCommand}>
                    <span className="stelis-chat-command-prompt" aria-hidden="true">
                      {">"}
                    </span>
                    <code>{result.reopenSession}</code>
                  </pre>
                )}
                {result.cwd && (
                  <span>
                    {labels.commandDirectory}: <code>{result.cwd}</code>
                  </span>
                )}
              </>
            )}
          </span>
        )}
      </span>
      {after}
      <span className="stelis-chat-preview-status" role="status">
        {status}
      </span>
    </div>
  );
}
