import { cn } from "cn";
import { ChevronDownIcon, type LucideIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { timeOf } from "./view.ts";

export function Card({
  label,
  icon: Icon,
  dot,
  status,
  at,
  took,
  actions,
  defaultOpen,
  children,
}: {
  label: string;
  icon: LucideIcon;
  dot: string;
  status: string;
  at: string;
  took?: string;
  actions?: ReactNode;
  defaultOpen: boolean;
  children: ReactNode;
}) {
  const [toggled, setToggled] = useState<boolean>();
  const open = toggled ?? defaultOpen;
  return (
    <section
      aria-label={label}
      className="my-1.5 rounded-xl border bg-card font-sans text-sm text-foreground shadow-sm"
    >
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-2 px-5 py-4">
        <button
          type="button"
          aria-expanded={open}
          className="flex min-w-56 flex-1 items-center gap-3 text-left"
          onClick={() => setToggled(!open)}
        >
          <span
            aria-hidden
            className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary text-primary-foreground"
          >
            <Icon className="size-5" />
          </span>
          <span className="grid min-w-0 flex-1 gap-0.5">
            <span className="truncate font-semibold">{label}</span>
            <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
              <span
                aria-hidden
                className={cn("size-2 shrink-0 rounded-full", dot)}
              />
              <span className="truncate">
                {status}
                {took && ` · ${took}`}
              </span>
            </span>
          </span>
          <time
            dateTime={at}
            className="shrink-0 text-xs text-muted-foreground tabular-nums"
          >
            {timeOf(at)}
          </time>
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-4 shrink-0 text-muted-foreground transition-transform",
              open && "rotate-180",
            )}
          />
        </button>
        <div className="flex flex-wrap items-center gap-1.5 empty:hidden">
          {actions}
        </div>
      </div>
      {open && (
        <div className="grid grid-cols-1 gap-4 border-t px-5 py-5">
          {children}
        </div>
      )}
    </section>
  );
}
