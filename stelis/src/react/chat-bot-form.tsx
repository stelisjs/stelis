import { useState } from "react";
import type { DynamicBotInstance } from "../core/bots/services/dynamic-bot-registry.js";
import { ChatAvatar, defaultLabels, type ChatLabels } from "./chat.js";
import {
  ChatBotSettings,
  useBotSettings,
  type ChatBotSettingsView,
} from "./chat-bot-settings.js";
import { ChatCreateBot } from "./chat-create-bot.js";
import { ChatBackButton } from "./chat-header-buttons.js";
import { ChatShadow } from "./chat-shadow.js";
import { useDynamicChatBots } from "./dynamic-chat-bots.js";
import { Button } from "./ui/button.js";
import { TooltipProvider } from "./ui/tooltip.js";

export type ChatBotFormSaved =
  | DynamicBotInstance
  | (ChatBotSettingsView & { id: string });

export interface ChatBotFormProps {
  /** The bot to edit; without it the form makes a new bot. */
  bot?: string;
  onSaved?: (bot: ChatBotFormSaved) => void;
  /** Draws a back button that calls it. */
  onCancel?: () => void;
  labels?: Partial<ChatLabels>;
}

/** The form that makes or edits a bot, filling the element it is mounted in. */
export function ChatBotForm(props: ChatBotFormProps) {
  return (
    <ChatShadow fill>
      <TooltipProvider>
        <EmbeddedBotForm key={props.bot} {...props} />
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
  const dynamic = useDynamicChatBots(true, true);
  const botSettings = useBotSettings(bot !== undefined);
  const [listed, setListed] = useState(false);
  if (!listed && !dynamic.loading && !dynamic.error) {
    setListed(true);
  }
  const instance = bot === undefined ? undefined : dynamic.editable[bot];
  const settings =
    bot === undefined || !listed || dynamic.instances[bot]
      ? undefined
      : botSettings.settings[bot];
  const header = (title: string) => (
    <header className="stelis-chat-header stelis-chat-toolbar">
      {onCancel && <ChatBackButton label={labels.back} onClick={onCancel} />}
      <div className="stelis-chat-title">
        <strong>{title}</strong>
      </div>
    </header>
  );
  const waiting = dynamic.error ? (
    <div className="stelis-chat-discovery-error" role="alert">
      <p>{labels.botTemplatesFailed}</p>
      <Button variant="ghost" type="button" onClick={dynamic.retry}>
        {labels.retryBotTemplates}
      </Button>
    </div>
  ) : (
    <p className="stelis-chat-empty" role="status">
      {labels.loading}
    </p>
  );
  const configured =
    bot === undefined
      ? undefined
      : dynamic.bots.find((each) => each.bot === bot);
  const title = configured?.title ?? bot ?? "";
  const body = () => {
    if (bot === undefined) {
      return dynamic.templates.length > 0 ? null : waiting;
    }
    if (instance) {
      return (
        <ChatCreateBot
          instance={instance}
          templates={dynamic.templates}
          labels={labels}
          onSaved={(saved) => onSaved?.(saved)}
        />
      );
    }
    if (!settings) {
      return waiting;
    }
    return (
      <ChatBotSettings
        bot={bot}
        title={title}
        identity={
          <div className="stelis-chat-side-identity">
            <ChatAvatar bot={bot} avatar={configured?.avatar} title={title} />
            <strong>{title}</strong>
          </div>
        }
        settings={settings}
        labels={labels}
        onSaved={(saved) => {
          botSettings.saved(bot, saved);
          onSaved?.({ ...saved, id: bot });
        }}
      />
    );
  };
  return (
    <div className="stelis-chat-workspace stelis-chat-bot-form">
      {bot === undefined && dynamic.templates.length > 0 ? (
        <ChatCreateBot
          templates={dynamic.templates}
          labels={labels}
          onCancel={onCancel}
          onSaved={(saved) => onSaved?.(saved)}
        />
      ) : (
        header(bot === undefined ? labels.newBot : labels.editBot)
      )}
      {body()}
    </div>
  );
}
