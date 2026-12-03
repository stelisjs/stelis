import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import {
  resolveExpression,
  resolveShape,
  type SquishExpression,
  type SquishShape,
} from "./catalog.js";
import { bodyColor } from "./color.js";
import { SquishEngine, type Gaze } from "./engine.js";
import { squishSvg } from "./svg.js";

export interface SquishmojiProps {
  /** Picks the colour, and the shape or the expression given as `"all"`. */
  seed: string;
  /** Defaults to `"circle"`. */
  shape?: SquishShape | "all";
  /** Defaults to `"neutral"`. */
  expression?: SquishExpression | "all";
  /** Width and height in pixels, or a CSS length. Defaults to 120. */
  size?: number | string;
  className?: string;
  style?: CSSProperties;
  /** Blinks and lets the eyes wander, unless the user prefers reduced motion. Defaults to true. */
  animate?: boolean;
  /** Floats gently while `animate` is on. */
  animWobble?: boolean;
  /** A click makes it angry for a moment, or excited when it is angry. */
  animOnClick?: boolean;
  /** Hovering surprises it, or makes it loving when it is surprised. */
  animOnHover?: boolean;
}

const CLICK_MILLISECONDS = 1500;

const now = () => performance.now() / 1000;

const listeners = new Set<(time: number) => void>();
let ticking = false;

function tick() {
  const time = now();
  for (const listener of listeners) {
    listener(time);
  }
  ticking = listeners.size > 0;
  if (ticking) {
    requestAnimationFrame(tick);
  }
}

function onFrame(listener: (time: number) => void): () => void {
  listeners.add(listener);
  if (!ticking) {
    ticking = true;
    requestAnimationFrame(tick);
  }
  return () => {
    listeners.delete(listener);
  };
}

function gazeAt(time: number): Gaze {
  const blink = (time + 1.35) % 4.7;
  return {
    lid: blink > 0.18 ? 1 : Math.max(0.035, Math.abs(blink / 0.09 - 1)),
    x: Math.sin(time * 0.64 + 0.8) * 12.4,
    y: Math.sin(time * 0.43 + 2.2) * 9.6,
  };
}

function wobbleAt(time: number): string {
  return `translate(${Math.sin(time * 1.7) * 1.5}px, ${Math.cos(time * 1.3) * 1.5}px) rotate(${Math.sin(time) * 0.45}deg)`;
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

/** A squishy face drawn from a seed, a shape and an expression. */
export function Squishmoji({
  seed,
  shape = "circle",
  expression = "neutral",
  size = 120,
  className,
  style,
  animate = true,
  animWobble = false,
  animOnClick = false,
  animOnHover = false,
}: SquishmojiProps) {
  const drawing = useRef<HTMLSpanElement>(null);
  const restore = useRef(0);
  const outline = resolveShape(seed, shape);
  const resting = resolveExpression(seed, expression);
  const [engine] = useState(() => new SquishEngine(outline, resting));
  const [clicked, setClicked] = useState<SquishExpression>();
  const [hovered, setHovered] = useState<SquishExpression>();
  const shown = clicked ?? (animOnHover ? hovered : undefined) ?? resting;
  const color = bodyColor(seed);
  const moving = animate && !prefersReducedMotion();

  useLayoutEffect(() => {
    const element = drawing.current!;
    let drawn = "";
    const draw = (time: number) => {
      const svg = squishSvg(
        engine.frame(time, moving ? gazeAt(time) : undefined),
        color,
        size,
        moving && animWobble ? wobbleAt(time) : undefined,
      );
      if (svg !== drawn) {
        element.innerHTML = svg;
        drawn = svg;
      }
    };
    const started = now();
    engine.setShape(outline, started);
    engine.setExpression(shown, started);
    draw(started);
    if (!moving && !engine.isBusy(started)) {
      return;
    }
    let visible = true;
    const stop = onFrame((time) => {
      if (!visible) {
        return;
      }
      draw(time);
      if (!moving && !engine.isBusy(time)) {
        stop();
      }
    });
    const observer = new IntersectionObserver((entries) => {
      visible = entries.at(-1)!.isIntersecting;
    });
    observer.observe(element);
    return () => {
      stop();
      observer.disconnect();
    };
  }, [engine, outline, shown, color, size, moving, animWobble]);

  useEffect(() => () => window.clearTimeout(restore.current), []);

  const click = () => {
    window.clearTimeout(restore.current);
    setClicked(shown === "angry" ? "excited" : "angry");
    restore.current = window.setTimeout(
      () => setClicked(undefined),
      CLICK_MILLISECONDS,
    );
  };

  const enter = () => {
    setHovered((clicked ?? resting) === "surprised" ? "loving" : "surprised");
  };

  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: "inline-block",
        lineHeight: 0,
        cursor: animOnClick ? "pointer" : undefined,
        ...style,
      }}
      onClick={animOnClick ? click : undefined}
      onPointerEnter={animOnHover ? enter : undefined}
      onPointerLeave={animOnHover ? () => setHovered(undefined) : undefined}
    >
      <span ref={drawing} style={{ display: "block", pointerEvents: "none" }} />
    </span>
  );
}
