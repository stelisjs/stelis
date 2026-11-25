import { cn } from "cn";
import { useRef, useState, type ReactNode } from "react";

export interface PanelLimits {
  min: number;
  max: number;
  initial: number;
}

const KEY_STEP = 16;

function storedWidth(key: string, { min, max, initial }: PanelLimits): number {
  const stored = Number(localStorage.getItem(key));
  return stored >= min && stored <= max ? stored : initial;
}

export function ResizablePanel({
  label,
  storageKey,
  limits,
  handle,
  fill = false,
  children,
}: {
  label: string;
  storageKey: string;
  limits: PanelLimits;
  handle: "start" | "end";
  fill?: boolean;
  children: ReactNode;
}) {
  const panel = useRef<HTMLElement>(null);
  const separator = useRef<HTMLDivElement>(null);
  const drag = useRef<
    { pointerId: number; x: number; width: number } | undefined
  >(undefined);
  const [width, setWidth] = useState(() => storedWidth(storageKey, limits));
  const outward = handle === "end" ? 1 : -1;

  const resize = (requested: number) => {
    const rest = (
      handle === "end"
        ? separator.current!.nextElementSibling
        : separator.current!.previousElementSibling
    ) as HTMLElement;
    const spare =
      rest.offsetWidth - parseFloat(getComputedStyle(rest).minWidth);
    const shown = panel.current!.offsetWidth;
    const most = Math.min(limits.max, shown + spare);
    const next = Math.round(Math.max(limits.min, Math.min(most, requested)));
    if (next === shown) {
      return;
    }
    setWidth(next);
    localStorage.setItem(storageKey, String(next));
  };

  const bar = !fill && (
    <div
      ref={separator}
      role="separator"
      tabIndex={0}
      aria-label={`Resize ${label}`}
      aria-orientation="vertical"
      aria-valuemin={limits.min}
      aria-valuemax={limits.max}
      aria-valuenow={width}
      className="relative z-10 w-px shrink-0 cursor-col-resize touch-none bg-border outline-none after:absolute after:inset-y-0 after:-inset-x-1 hover:bg-ring focus-visible:bg-ring"
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) {
          return;
        }
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          x: event.clientX,
          width: panel.current!.offsetWidth,
        };
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId === event.pointerId) {
          resize(
            drag.current.width + outward * (event.clientX - drag.current.x),
          );
        }
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId === event.pointerId) {
          event.currentTarget.releasePointerCapture(event.pointerId);
        }
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") {
          return;
        }
        event.preventDefault();
        const step = event.key === "ArrowRight" ? KEY_STEP : -KEY_STEP;
        resize(panel.current!.offsetWidth + outward * step);
      }}
    />
  );

  return (
    <>
      {handle === "start" && bar}
      <aside
        ref={panel}
        aria-label={label}
        className={cn(
          "flex flex-col overflow-hidden bg-card",
          fill && "flex-1",
        )}
        style={{ width: fill ? undefined : width, minWidth: limits.min }}
      >
        {children}
      </aside>
      {handle === "end" && bar}
    </>
  );
}
