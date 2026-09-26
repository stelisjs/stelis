import { useEffect, useRef, useState } from "react";

export function ChatBotSelect({
  id,
  choices,
  value,
  onChange,
  required,
  multiple = false,
  moreLabel = "",
  ...aria
}: {
  id: string;
  choices: unknown[];
  value: unknown;
  onChange(value: unknown): void;
  required: boolean;
  multiple?: boolean;
  moreLabel?: string;
  "aria-describedby"?: string;
  "aria-invalid"?: boolean;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const values = multiple ? (Array.isArray(value) ? value : []) : [value];
  const isSelected = (index: number) => values.includes(choices[index]);
  const selected = choices.findIndex((_, index) => isSelected(index));
  const show = () => {
    setActive(Math.max(0, selected));
    setOpen(true);
  };
  const choose = (index: number) => {
    if (multiple) {
      const choice = choices[index];
      onChange(
        values.includes(choice)
          ? values.filter((item) => item !== choice)
          : choices.filter((item, position) => position === index || values.includes(item)),
      );
    } else {
      onChange(choices[index]);
      setOpen(false);
    }
  };
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", dismiss);
    return () => document.removeEventListener("pointerdown", dismiss);
  }, [open]);
  const chosen = choices.filter((_, index) => isSelected(index)).map(String);
  const label =
    chosen.length > 2 && moreLabel
      ? `${chosen.slice(0, 2).join(", ")} ${moreLabel.replace("{count}", String(chosen.length - 2))}`
      : chosen.join(", ");
  return (
    <div className="stelis-chat-config-select" ref={root}>
      <button
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? `${id}-options` : undefined}
        aria-activedescendant={open ? `${id}-option-${active}` : undefined}
        aria-required={required}
        {...aria}
        onClick={() => (open ? setOpen(false) : show())}
        onBlur={() => setOpen(false)}
        onKeyDown={(event) => {
          if (event.key === "Escape" && open) {
            event.preventDefault();
            event.stopPropagation();
            setOpen(false);
          } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            if (!open) show();
            else
              setActive((index) =>
                Math.max(
                  0,
                  Math.min(choices.length - 1, index + (event.key === "ArrowDown" ? 1 : -1)),
                ),
              );
          } else if (open && (event.key === "Home" || event.key === "End")) {
            event.preventDefault();
            setActive(event.key === "Home" ? 0 : choices.length - 1);
          } else if (open && (event.key === "Enter" || event.key === " ")) {
            event.preventDefault();
            choose(active);
          } else if (
            event.key.length === 1 &&
            !event.ctrlKey &&
            !event.metaKey &&
            !event.altKey &&
            event.key !== " "
          ) {
            const index = choices.findIndex((choice) =>
              String(choice).toLowerCase().startsWith(event.key.toLowerCase()),
            );
            if (index >= 0) {
              event.preventDefault();
              setOpen(true);
              setActive(index);
            }
          }
        }}
      >
        <span>{label || "—"}</span>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path d="m4 6 4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </button>
      {open && (
        <ul
          id={`${id}-options`}
          role="listbox"
          aria-labelledby={id}
          aria-multiselectable={multiple || undefined}
        >
          {choices.map((choice, index) => (
            <li
              key={index}
              id={`${id}-option-${index}`}
              role="option"
              aria-selected={isSelected(index)}
              data-active={index === active}
              onPointerDown={(event) => event.preventDefault()}
              onPointerMove={() => setActive(index)}
              onClick={() => choose(index)}
            >
              {multiple && (
                <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                  <rect x="1.5" y="1.5" width="13" height="13" rx="3" />
                  <path d="m4.5 8 2.5 2.5 4.5-5" />
                </svg>
              )}
              {String(choice)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
