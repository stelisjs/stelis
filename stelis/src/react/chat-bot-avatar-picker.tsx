import { useEffect, useId, useRef, useState } from "react";
import type { BotAvatarId } from "../bots/bot-avatars.js";
import { CHAT_BOT_AVATARS } from "./chat-bot-avatars.js";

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
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const activeOption = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const selected = CHAT_BOT_AVATARS.findIndex((entry) => entry.id === value);
  const avatar = CHAT_BOT_AVATARS[selected]!;
  const show = () => {
    setActive(selected);
    setOpen(true);
  };
  const choose = (index: number) => {
    onChange(CHAT_BOT_AVATARS[index]!.id);
    setOpen(false);
  };
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  useEffect(() => {
    if (open) activeOption.current?.scrollIntoView?.({ block: "nearest" });
  }, [open, active]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);

  return (
    <div className="stelis-chat-avatar-picker" ref={root}>
      <button
        id={id}
        type="button"
        role="combobox"
        className="stelis-chat-avatar-trigger"
        value={value}
        disabled={disabled}
        aria-label={`${label}: ${avatar.name}`}
        title={`${label}: ${avatar.name}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-options` : undefined}
        aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (["ArrowRight", "ArrowLeft", "ArrowDown", "ArrowUp"].includes(event.key)) {
            event.preventDefault();
            if (!open) show();
            else {
              const offset = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 6, ArrowUp: -6 }[
                event.key
              ]!;
              setActive((index) =>
                Math.max(0, Math.min(CHAT_BOT_AVATARS.length - 1, index + offset)),
              );
            }
          } else if (open && (event.key === "Home" || event.key === "End")) {
            event.preventDefault();
            setActive(event.key === "Home" ? 0 : CHAT_BOT_AVATARS.length - 1);
          } else if (open && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            choose(active);
          }
        }}
      >
        <img src={avatar.src} alt="" />
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && (
        <div
          id={`${id}-options`}
          role="listbox"
          aria-label={label}
          className="stelis-chat-avatar-options"
        >
          {CHAT_BOT_AVATARS.map((entry, index) => (
            <button
              key={entry.id}
              ref={active === index ? activeOption : undefined}
              id={`${id}-option-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              value={entry.id}
              aria-label={entry.name}
              aria-selected={entry.id === value}
              title={entry.name}
              data-active={active === index}
              onPointerDown={(event) => event.preventDefault()}
              onClick={() => choose(index)}
            >
              <img src={entry.src} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
