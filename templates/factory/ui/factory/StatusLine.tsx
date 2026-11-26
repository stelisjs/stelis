import { cn } from "cn";
import { LayersIcon, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";

export interface Mark {
  icon: LucideIcon;
  tone?: string;
}

export interface StatusEvent extends Mark {
  id: string;
  text: string;
}

function Line({ icon: Icon, tone, children }: Mark & { children: ReactNode }) {
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1.5">
      <Icon aria-hidden className={cn("size-3.5 shrink-0", tone)} />
      <span className="truncate">{children}</span>
    </span>
  );
}

export function StatusLine({ events }: { events: StatusEvent[] }) {
  const [open, setOpen] = useState(false);
  const [first, second, ...more] = events;
  if (first === undefined) {
    return null;
  }
  const summary =
    second === undefined ? (
      <Line icon={first.icon} tone={first.tone}>
        {first.text}
      </Line>
    ) : (
      <Line icon={LayersIcon}>
        {first.text}, {second.text}
        {more.length > 0 && ` + ${more.length} more`}
      </Line>
    );
  return (
    <p className="my-1 flex justify-center font-sans text-xs text-muted-foreground">
      {more.length === 0 ? (
        summary
      ) : (
        <button
          type="button"
          aria-expanded={open}
          className="grid max-w-full min-w-0 justify-items-center gap-1 hover:text-foreground"
          onClick={() => setOpen(!open)}
        >
          {open
            ? events.map(({ id, text, ...mark }) => (
                <Line key={id} {...mark}>
                  {text}
                </Line>
              ))
            : summary}
        </button>
      )}
    </p>
  );
}
