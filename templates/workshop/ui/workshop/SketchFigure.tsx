import { MaximizeIcon, MinimizeIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SlideElement } from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import { Canvas } from "./Sketch.tsx";

export default function SketchFigure({
  name,
  elements,
}: {
  name: string;
  elements: SlideElement[] | undefined;
}) {
  const figure = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const changed = () =>
      setFullscreen(document.fullscreenElement === figure.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  if (!elements) {
    return (
      <p className="m-0 text-muted-foreground">
        There is no sketch named {name}.
      </p>
    );
  }
  const toggle = () =>
    void (fullscreen
      ? document.exitFullscreen()
      : figure.current?.requestFullscreen());
  return (
    <figure
      ref={figure}
      aria-label={name}
      className="m-0 flex h-96 flex-col gap-2 [&:fullscreen]:bg-card! [&:fullscreen]:p-6!"
    >
      <div className="relative flex min-h-0 flex-1">
        <Canvas elements={elements} />
        {!fullscreen && (
          <div
            aria-hidden
            className="absolute inset-0 cursor-zoom-in"
            onClick={toggle}
          />
        )}
      </div>
      <figcaption className="flex items-center justify-between gap-2">
        <span className="text-sm text-muted-foreground">{name}</span>
        <Button variant="outline" size="sm" onClick={toggle}>
          {fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
          {fullscreen ? "Exit full screen" : "Full screen"}
        </Button>
      </figcaption>
    </figure>
  );
}
