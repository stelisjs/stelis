import { useEffect, useRef, useState } from "react";

interface Metrics {
  size: number;
  min: number;
  max: number;
  horizontal: boolean;
}

/** Resize the adjacent sidebar without remounting any bot or chat state. */
export function ChatResizeHandle({
  side,
  label,
  sessionsVisible,
}: {
  side: "bots" | "sessions";
  label: string;
  sessionsVisible?: boolean;
}) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<{ pointerId: number; start: number; size: number } | undefined>(undefined);
  const [metrics, setMetrics] = useState<Metrics>({ size: 0, min: 0, max: 0, horizontal: false });

  const measure = (): Metrics => {
    const pane = handle.current!.parentElement!;
    const panel = pane.closest<HTMLDialogElement>(".stelis-chat-panel")!;
    const horizontal = side === "sessions" && window.matchMedia("(max-width: 580px)").matches;
    const bounds = pane.getBoundingClientRect();
    const size = Math.round(horizontal ? bounds.height : bounds.width);
    const min = horizontal ? 100 : side === "bots" ? 180 : 200;
    const available =
      side === "bots"
        ? pane.parentElement!.clientWidth -
          (panel.querySelector<HTMLElement>(".stelis-chat-session-sidebar")?.getBoundingClientRect()
            .width ?? 0)
        : horizontal
          ? pane.parentElement!.clientHeight -
            (pane.parentElement!.querySelector<HTMLElement>(".stelis-chat-toolbar")?.offsetHeight ??
              0)
          : pane.parentElement!.clientWidth;
    return { size, min, max: Math.max(min, available - (horizontal ? 220 : 280)), horizontal };
  };

  useEffect(() => {
    const pane = handle.current!.parentElement!;
    const panel = pane.closest(".stelis-chat-panel")!;
    const update = () => {
      const next = measure();
      setMetrics((previous) =>
        previous.size === next.size &&
        previous.min === next.min &&
        previous.max === next.max &&
        previous.horizontal === next.horizontal
          ? previous
          : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    observer.observe(pane);
    observer.observe(pane.parentElement!);
    const sessions = panel.querySelector(".stelis-chat-session-sidebar");
    if (side === "bots" && sessions) observer.observe(sessions);
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [side, sessionsVisible]);

  const resize = (size: number, current = measure()) => {
    const value = Math.round(Math.max(current.min, Math.min(current.max, size)));
    const panel = handle.current!.closest<HTMLElement>(".stelis-chat-panel")!;
    panel.style.setProperty(
      `--stelis-chat-${side}-${current.horizontal ? "height" : "width"}`,
      `${value}px`,
    );
    setMetrics({ ...current, size: value });
  };

  return (
    <div
      ref={handle}
      className={`stelis-chat-resize-handle stelis-chat-resize-${side}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation={metrics.horizontal ? "horizontal" : "vertical"}
      aria-valuemin={metrics.min}
      aria-valuemax={metrics.max}
      aria-valuenow={metrics.size}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) return;
        const current = measure();
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          start: current.horizontal ? event.clientY : event.clientX,
          size: current.size,
        };
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        const current = measure();
        const position = current.horizontal ? event.clientY : event.clientX;
        resize(
          drag.current.size + (position - drag.current.start) * (side === "bots" ? 1 : -1),
          current,
        );
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId) return;
        drag.current = undefined;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
      onKeyDown={(event) => {
        const current = measure();
        const decrease = current.horizontal ? "ArrowUp" : "ArrowLeft";
        const increase = current.horizontal ? "ArrowDown" : "ArrowRight";
        if (![decrease, increase, "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const delta =
          (event.key === increase ? 1 : -1) *
          (side === "bots" ? 1 : -1) *
          (event.shiftKey ? 40 : 10);
        resize(
          event.key === "Home"
            ? current.min
            : event.key === "End"
              ? current.max
              : current.size + delta,
          current,
        );
      }}
    />
  );
}
