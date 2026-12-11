import { useId, useState } from "react";
import { ChatDisclosure } from "./chat-disclosure.js";
import { Button } from "./ui/button.js";
import { Label } from "./ui/label.js";
import { useChats } from "./chats.js";
import { useStelisClient } from "./provider.js";
import { sendForResult } from "./system-requests.js";
import type { PluginView } from "./chat-plugin-settings.js";
import { RemoveBotTrigger } from "../core/system/commands/stelis-commands.js";
import {
  isEventTrigger,
  triggerSummary,
  type BotTrigger,
} from "../core/bots/definitions/bot-trigger.js";

export interface BotTriggerLabels {
  botTriggers: string;
  botTriggersHelp: string;
  removeBotTrigger: string;
  removeBotTriggerFailed: string;
  botTriggerPaused: string;
  botTriggerUnused: string;
}

export const botTriggerLabels: BotTriggerLabels = {
  botTriggers: "Triggers",
  botTriggersHelp: "The bot sets these itself. Ask it to add or change one.",
  removeBotTrigger: "Remove",
  removeBotTriggerFailed: "Could not remove the trigger. Try again.",
  botTriggerPaused:
    "Paused: it fired more than 10 times in an hour. Ask the bot to set it again.",
  botTriggerUnused:
    "Fires no more: the bot does not use the plugin {plugin}, whose event this is.",
};

const NO_TRIGGERS: readonly BotTrigger[] = [];

export function ChatBotTriggers({
  bot,
  plugins,
  listed,
  labels,
}: {
  bot: string;
  plugins: readonly string[];
  listed: readonly PluginView[] | undefined;
  labels: BotTriggerLabels;
}) {
  const id = useId();
  const client = useStelisClient();
  const triggers = useChats(
    (chats) => chats.instances[bot]?.triggers ?? NO_TRIGGERS,
  );
  const [removing, setRemoving] = useState<string>();
  const [error, setError] = useState("");
  if (triggers.length === 0) {
    return null;
  }
  const remove = async (name: string) => {
    setRemoving(name);
    setError("");
    try {
      await sendForResult(client, {
        kind: "command",
        type: RemoveBotTrigger.name,
        payload: { bot, name },
      });
    } catch {
      setError(labels.removeBotTriggerFailed);
    } finally {
      setRemoving(undefined);
    }
  };
  const unusedPlugin = ({ on }: BotTrigger) => {
    if (!isEventTrigger(on)) {
      return undefined;
    }
    const owner = listed?.find((plugin) =>
      plugin.botTriggers.includes(on.event),
    );
    return owner === undefined || plugins.includes(owner.name)
      ? undefined
      : owner.name;
  };
  return (
    <div
      className="stelis-chat-bot-triggers"
      role="group"
      aria-labelledby={`${id}-triggers`}
    >
      <Label id={`${id}-triggers`}>{labels.botTriggers}</Label>
      <p className="stelis-chat-config-help">{labels.botTriggersHelp}</p>
      <ul>
        {triggers.map((trigger) => {
          const unused = unusedPlugin(trigger);
          const notes = [
            trigger.paused ? labels.botTriggerPaused : undefined,
            unused === undefined
              ? undefined
              : labels.botTriggerUnused.replace("{plugin}", () => unused),
          ].filter((note) => note !== undefined);
          return (
            <li key={trigger.name}>
              <ChatDisclosure
                label={<code>{triggerSummary(trigger.on)}</code>}
                attention={notes.length > 0 ? notes.join(" ") : undefined}
              >
                <strong>{trigger.name}</strong>
                <p>{trigger.message}</p>
                {notes.map((note) => (
                  <small key={note} className="stelis-chat-bot-trigger-note">
                    {note}
                  </small>
                ))}
                <Button
                  variant="outline"
                  size="sm"
                  type="button"
                  disabled={removing !== undefined}
                  aria-label={`${labels.removeBotTrigger} ${trigger.name}`}
                  onClick={() => void remove(trigger.name)}
                >
                  {labels.removeBotTrigger}
                </Button>
              </ChatDisclosure>
            </li>
          );
        })}
      </ul>
      {error && (
        <p className="stelis-chat-config-error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
