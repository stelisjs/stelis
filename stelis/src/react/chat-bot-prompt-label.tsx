import { useId, useState } from "react";
import type { ChatLabels } from "./chat.js";
import type { useBotCommandPreview } from "./chat-bot-command-preview.js";

export function ChatBotPromptLabel({
  htmlFor,
  title,
  labels,
  preview,
}: {
  htmlFor: string;
  title: string;
  labels: ChatLabels;
  preview: ReturnType<typeof useBotCommandPreview>;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className="stelis-chat-prompt-label">
      <label htmlFor={htmlFor}>{title}</label>
      <div
        className="stelis-chat-prompt-variables"
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={(event) => {
          if (!event.currentTarget.contains(document.activeElement)) setOpen(false);
        }}
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
        }}
      >
        <button
          type="button"
          aria-label={`${labels.stateVariables}: ${title}`}
          aria-describedby={open ? id : undefined}
          onFocus={() => setOpen(true)}
          onClick={() => setOpen(true)}
          onKeyDown={(event) => {
            if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
          }}
        >
          {labels.stateVariables}
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10 9v5" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="10" cy="6" r="1" fill="currentColor" />
          </svg>
        </button>
        {open && (
          <div id={id} role="tooltip" className="stelis-chat-prompt-variables-tooltip">
            <p>{labels.stateVariablesHelp}</p>
            {preview.status || preview.error ? (
              <p role="status">{preview.status || preview.error}</p>
            ) : preview.stateNames.length ? (
              <ul>
                {preview.stateNames.map((name) => (
                  <li key={name}>
                    <code>{`{{${name}}}`}</code>
                  </li>
                ))}
              </ul>
            ) : (
              <p>{labels.noStateVariables}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
