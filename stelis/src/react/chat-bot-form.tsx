import type { BotInstance } from "../core/bots/services/bot-registry.js";
import { defaultLabels, type ChatLabels } from "./chat.js";
import { ChatCreateBot } from "./chat-create-bot.js";
import { ChatBackButton } from "./chat-header-buttons.js";
import { ChatShadow } from "./chat-shadow.js";
import { useChatBots } from "./chat-bots.js";
import { FolderPicker, type PickFolder } from "./chat-bot-folder.js";
import { Button } from "./ui/button.js";
import { TooltipProvider } from "./ui/tooltip.js";

export interface ChatBotFormProps {
  /** The bot to edit; without it the form makes a new bot. */
  bot?: string;
  onSaved?: (bot: BotInstance) => void;
  /** Draws a back button that calls it. */
  onCancel?: () => void;
  labels?: Partial<ChatLabels>;
  /** Offers a folder picker beside the folder field, as `<Chat pickFolder>` does. */
  pickFolder?: PickFolder;
}

/** The form that makes or edits a bot, filling the element it is mounted in. */
export function ChatBotForm(props: ChatBotFormProps) {
  return (
    <ChatShadow fill>
      <TooltipProvider>
        <FolderPicker.Provider value={props.pickFolder}>
          <EmbeddedBotForm key={props.bot} {...props} />
        </FolderPicker.Provider>
      </TooltipProvider>
    </ChatShadow>
  );
}

function EmbeddedBotForm({
  bot,
  onSaved,
  onCancel,
  labels: overrides,
}: ChatBotFormProps) {
  const labels = { ...defaultLabels, ...overrides };
  const bots = useChatBots(true, true);
  const instance = bot === undefined ? undefined : bots.editable[bot];
  const header = (
    <header className="stelis-chat-header stelis-chat-toolbar">
      {onCancel && <ChatBackButton label={labels.back} onClick={onCancel} />}
      <div className="stelis-chat-title">
        <strong>{bot === undefined ? labels.newBot : labels.editBot}</strong>
      </div>
    </header>
  );
  const waiting = bots.error ? (
    <div className="stelis-chat-discovery-error" role="alert">
      <p>{labels.botTemplatesFailed}</p>
      <Button variant="ghost" type="button" onClick={bots.retry}>
        {labels.retryBotTemplates}
      </Button>
    </div>
  ) : (
    <p className="stelis-chat-empty" role="status">
      {labels.loading}
    </p>
  );
  if (bot === undefined && bots.templates.length > 0) {
    return (
      <div className="stelis-chat-workspace stelis-chat-bot-form">
        <ChatCreateBot
          templates={bots.templates}
          labels={labels}
          onCancel={onCancel}
          onSaved={(saved) => onSaved?.(saved)}
        />
      </div>
    );
  }
  return (
    <div className="stelis-chat-workspace stelis-chat-bot-form">
      {header}
      {instance ? (
        <ChatCreateBot
          instance={instance}
          templates={bots.templates}
          labels={labels}
          onSaved={(saved) => onSaved?.(saved)}
        />
      ) : (
        waiting
      )}
    </div>
  );
}
