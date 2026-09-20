import type { ChatLabels } from "./chat.js";
import type { useBotCommandPreview } from "./chat-bot-command-preview.js";
import { useHoverPopover } from "./chat-hover-popover.js";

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
  const popover = useHoverPopover();
  return (
    <div className="stelis-chat-prompt-label">
      <label htmlFor={htmlFor}>{title}</label>
      <div className="stelis-chat-prompt-variables" {...popover.wrapper}>
        <button
          type="button"
          aria-label={`${labels.stateVariables}: ${title}`}
          {...popover.trigger}
        >
          {labels.stateVariables}
          <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
            <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
            <path d="M10 9v5" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="10" cy="6" r="1" fill="currentColor" />
          </svg>
        </button>
        {popover.open && (
          <div id={popover.id} role="tooltip" className="stelis-chat-prompt-variables-tooltip">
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
