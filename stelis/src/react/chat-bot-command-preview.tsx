import { Button } from "./ui/button.js";
import { useEffect, useState } from "react";
import { useStelisClient } from "./provider.js";
import { ask } from "./system-requests.js";
import type { ChatLabels } from "./chat.js";
import type { DynamicBotPreview } from "../core/bots/services/dynamic-bot-preview.js";
import { PreviewDynamicBot } from "../core/system/commands/stelis-commands.js";

export function useBotCommandPreview(
  input: Record<string, unknown> | null,
  labels: ChatLabels,
) {
  const client = useStelisClient();
  const body = input === null ? null : JSON.stringify(input);
  const [snapshot, setSnapshot] = useState<{
    body: string;
    result?: DynamicBotPreview;
    error?: string;
  }>();
  useEffect(() => {
    if (body === null) {
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      const input: unknown = JSON.parse(body);
      void ask<DynamicBotPreview>(client, {
        kind: "query",
        type: PreviewDynamicBot.name,
        payload: input,
      })
        .then((result) => {
          if (current) {
            setSnapshot({ body, result });
          }
        })
        .catch((error: unknown) => {
          if (current) {
            setSnapshot({
              body,
              error:
                error instanceof Error
                  ? error.message
                  : labels.commandPreviewFailed,
            });
          }
        });
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [body, client, labels.commandPreviewFailed]);
  const pending = body !== null && snapshot?.body !== body;
  const status = body === null ? labels.checkBotSettings : "";
  const result = snapshot?.result;
  const configKeys =
    input?.config && typeof input.config === "object"
      ? Object.keys(input.config)
      : [];
  const stateNames = [
    ...new Set([...configKeys, ...(result?.stateVariables ?? [])]),
  ].filter((name) => result?.stateVariables.includes(name));
  return {
    pending,
    status,
    result,
    stateNames,
    error: snapshot?.error,
    invalid: body === null,
  };
}

export function ChatBotCommandPreview({
  preview,
  labels,
}: {
  preview: ReturnType<typeof useBotCommandPreview>;
  labels: ChatLabels;
}) {
  const { pending, status, result, error, invalid } = preview;
  return (
    <section
      className="stelis-chat-command-preview"
      aria-label={labels.commandPreview}
      aria-busy={pending || invalid}
    >
      {error ? (
        <div className="stelis-chat-command-box">
          <span className="stelis-chat-config-error">{error}</span>
        </div>
      ) : result === undefined ? null : (
        <>
          <Command
            caption={labels.newSessionCommand}
            text={result.newSession}
          />
          {result.cwd && (
            <p>
              {labels.commandDirectory}: <code>{result.cwd}</code>
            </p>
          )}
        </>
      )}
      <p className="stelis-chat-preview-status" role="status">
        {status}
      </p>
    </section>
  );
}

function Command({ caption, text }: { caption: string; text: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="stelis-chat-command">
      <Button
        variant="secondary"
        type="button"
        className="stelis-chat-command-box"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
      >
        <span className="stelis-chat-command-prompt" aria-hidden="true">
          {">"}
        </span>
        <code>{text}</code>
      </Button>
      <span>{caption}</span>
    </div>
  );
}
