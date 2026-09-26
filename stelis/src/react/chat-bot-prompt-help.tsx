import { Button } from "./ui/button.js";
import type { ChatLabels } from "./chat.js";
import type { useBotCommandPreview } from "./chat-bot-command-preview.js";
import { Tooltip, TooltipContent, TooltipTrigger } from "./ui/tooltip.js";

export function ChatBotPromptHelp({
  title,
  labels,
  preview,
}: {
  title: string;
  labels: ChatLabels;
  preview: ReturnType<typeof useBotCommandPreview>;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button
            variant="ghost"
            type="button"
            className="stelis-chat-prompt-help"
            aria-label={`${labels.stateVariables}: ${title}`}
          />
        }
      >
        {labels.stateVariables}
        <svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true">
          <circle cx="10" cy="10" r="8" fill="none" stroke="currentColor" strokeWidth="1.5" />
          <path d="M10 9v5" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="10" cy="6" r="1" fill="currentColor" />
        </svg>
      </TooltipTrigger>
      <TooltipContent side="right" className="st:max-w-72 st:max-h-72 st:overflow-auto">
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
      </TooltipContent>
    </Tooltip>
  );
}
