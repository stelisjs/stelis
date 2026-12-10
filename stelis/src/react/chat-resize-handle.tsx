import { useEffect, useRef, useState } from "react";

interface Metrics {
  size: number;
  min: number;
  max: number;
}

const MIN_WIDTH = 180;
const MIN_CONVERSATION_WIDTH = 280;

export function ChatResizeHandle({ label }: { label: string }) {
  const handle = useRef<HTMLDivElement>(null);
  const drag = useRef<
    { pointerId: number; start: number; size: number } | undefined
  >(undefined);
  const [metrics, setMetrics] = useState<Metrics>({ size: 0, min: 0, max: 0 });

  const measure = (): Metrics => {
    const pane = handle.current!.parentElement!;
    const size = Math.round(pane.getBoundingClientRect().width);
    const available = pane.parentElement!.clientWidth;
    return {
      size,
      min: MIN_WIDTH,
      max: Math.max(MIN_WIDTH, available - MIN_CONVERSATION_WIDTH),
    };
  };

  useEffect(() => {
    const pane = handle.current!.parentElement!;
    const panel = pane.closest(".stelis-chat-panel")!;
    const update = () => {
      const next = measure();
      setMetrics((previous) =>
        previous.size === next.size &&
        previous.min === next.min &&
        previous.max === next.max
          ? previous
          : next,
      );
    };
    const observer = new ResizeObserver(update);
    observer.observe(panel);
    observer.observe(pane);
    observer.observe(pane.parentElement!);
    window.addEventListener("resize", update);
    update();
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
    };
  }, []);

  const resize = (size: number, current = measure()) => {
    const value = Math.round(
      Math.max(current.min, Math.min(current.max, size)),
    );
    const panel = handle.current!.closest<HTMLElement>(".stelis-chat-panel")!;
    panel.style.setProperty("--stelis-chat-bots-width", `${value}px`);
    setMetrics({ ...current, size: value });
  };

  return (
    <div
      ref={handle}
      className="stelis-chat-resize-handle stelis-chat-resize-bots"
      role="separator"
      tabIndex={0}
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={metrics.min}
      aria-valuemax={metrics.max}
      aria-valuenow={metrics.size}
      onPointerDown={(event) => {
        if (event.button !== 0 || !event.isPrimary) {
          return;
        }
        const current = measure();
        event.preventDefault();
        event.currentTarget.focus();
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = {
          pointerId: event.pointerId,
          start: event.clientX,
          size: current.size,
        };
      }}
      onPointerMove={(event) => {
        if (drag.current?.pointerId !== event.pointerId) {
          return;
        }
        resize(drag.current.size + event.clientX - drag.current.start);
      }}
      onPointerUp={(event) => {
        if (drag.current?.pointerId !== event.pointerId) {
          return;
        }
        drag.current = undefined;
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onLostPointerCapture={() => {
        drag.current = undefined;
      }}
      onKeyDown={(event) => {
        const current = measure();
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) {
          return;
        }
        event.preventDefault();
        const delta =
          (event.key === "ArrowRight" ? 1 : -1) * (event.shiftKey ? 40 : 10);
        let size = current.size + delta;
        if (event.key === "Home") {
          size = current.min;
        } else if (event.key === "End") {
          size = current.max;
        }
        resize(size, current);
      }}
    />
  );
}
