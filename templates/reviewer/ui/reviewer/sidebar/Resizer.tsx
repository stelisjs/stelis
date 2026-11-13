import { useRef } from "react";

export function Resizer({
  className,
  label,
  axis,
  size,
  bounds,
  onResize,
}: {
  className: string;
  label: string;
  axis: "x" | "y";
  size: number;
  bounds: { min: number; max: number };
  onResize: (size: number) => void;
}) {
  const drag = useRef<{ at: number; size: number } | undefined>(undefined);
  const at = (event: { clientX: number; clientY: number }) =>
    axis === "x" ? event.clientX : -event.clientY;
  const [shrink, grow] = axis === "x" ? ["ArrowLeft", "ArrowRight"] : ["ArrowDown", "ArrowUp"];
  return (
    <div
      className={className}
      role="separator"
      aria-orientation={axis === "x" ? "vertical" : "horizontal"}
      aria-label={label}
      aria-valuenow={size}
      aria-valuemin={bounds.min}
      aria-valuemax={bounds.max}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        drag.current = { at: at(event), size };
      }}
      onPointerMove={(event) => {
        if (drag.current) {
          onResize(drag.current.size + at(event) - drag.current.at);
        }
      }}
      onPointerUp={() => (drag.current = undefined)}
      onPointerCancel={() => (drag.current = undefined)}
      onKeyDown={(event) => {
        if (event.key === shrink) {
          onResize(size - 16);
        }
        if (event.key === grow) {
          onResize(size + 16);
        }
      }}
    />
  );
}
