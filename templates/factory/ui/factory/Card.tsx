import { cn } from "cn";
import { ChevronDownIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { timeOf } from "./view.ts";

export function Card({
  label,
  dot,
  status,
  at,
  took,
  defaultOpen,
  children,
}: {
  label: string;
  dot: string;
  status: string;
  at: string;
  took?: string;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [toggled, setToggled] = useState<boolean>();
  const open = toggled ?? defaultOpen;
  return (
    <section
      aria-label={label}
      className="rounded-xl border bg-card font-sans text-sm text-foreground shadow-xs"
    >
      <button
        type="button"
        aria-expanded={open}
        className="flex w-full items-center gap-3 px-4 py-3 text-left"
        onClick={() => setToggled(!open)}
      >
        <span className="font-medium">{label}</span>
        <span className="flex min-w-0 flex-1 items-center gap-1.5 text-xs text-muted-foreground">
          <span
            aria-hidden
            className={cn("size-2 shrink-0 rounded-full", dot)}
          />
          <span className="truncate">{status}</span>
        </span>
        <time
          dateTime={at}
          className="shrink-0 text-xs text-muted-foreground tabular-nums"
        >
          {timeOf(at)}
          {took && ` · ${took}`}
        </time>
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-4 shrink-0 text-muted-foreground transition-transform",
            open && "rotate-180",
          )}
        />
      </button>
      {open && (
        <div className="grid grid-cols-1 gap-4 border-t px-4 py-4">
          {children}
        </div>
      )}
    </section>
  );
}
