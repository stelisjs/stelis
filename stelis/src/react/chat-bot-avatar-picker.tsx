import { useState } from "react";
import type { BotAvatarId } from "../core/bots/definitions/bot-avatars.js";
import { CHAT_BOT_AVATARS } from "./chat-bot-avatars.js";
import { Button } from "./ui/button.js";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover.js";
import { Squishmoji } from "./squishmoji/squishmoji.js";

export function ChatBotAvatarPicker({
  value,
  onChange,
  label,
  disabled,
}: {
  value: BotAvatarId;
  onChange(value: BotAvatarId): void;
  label: string;
  disabled: boolean;
}) {
  const [open, setOpen] = useState(false);
  const avatar = CHAT_BOT_AVATARS.find((entry) => entry.id === value)!;
  return (
    <Popover open={!disabled && open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="icon"
            className="stelis-chat-avatar-trigger"
            value={value}
            disabled={disabled}
            aria-label={`${label}: ${avatar.name}`}
            title={`${label}: ${avatar.name}`}
          />
        }
      >
        <Squishmoji {...avatar.face} size={32} animOnHover />
      </PopoverTrigger>
      <PopoverContent
        align="start"
        aria-label={label}
        className="stelis-chat-avatar-options"
      >
        {CHAT_BOT_AVATARS.map((entry) => (
          <Button
            key={entry.id}
            value={entry.id}
            type="button"
            variant={entry.id === value ? "secondary" : "ghost"}
            size="icon"
            aria-label={entry.name}
            aria-pressed={entry.id === value}
            onClick={() => {
              onChange(entry.id);
              setOpen(false);
            }}
          >
            <Squishmoji {...entry.face} size={32} animate={false} animOnHover />
          </Button>
        ))}
      </PopoverContent>
    </Popover>
  );
}
