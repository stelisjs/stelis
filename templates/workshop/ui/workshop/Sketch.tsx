import {
  convertToExcalidrawElements,
  Excalidraw,
} from "@excalidraw/excalidraw";
import "@excalidraw/excalidraw/index.css";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  MaximizeIcon,
  MinimizeIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Slide, SlideElement } from "../../events/schema.ts";
import { Button } from "./components/ui/button.tsx";
import { MarkdownView } from "./MarkdownView.tsx";

type Skeletons = Parameters<typeof convertToExcalidrawElements>[0];

const drawn = (elements: SlideElement[]) =>
  convertToExcalidrawElements(elements as Skeletons);

const fit = (api: ExcalidrawImperativeAPI) =>
  api.scrollToContent(api.getSceneElements(), {
    fitToViewport: true,
    viewportZoomFactor: 0.9,
  });

export function Canvas({ elements }: { elements: SlideElement[] }) {
  const [initial] = useState(() => ({ elements: drawn(elements) }));
  const [api, setApi] = useState<ExcalidrawImperativeAPI>();
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!api) {
      return;
    }
    let size: string | undefined;
    return api.onChange((_, { width, height }) => {
      const drawnAt = `${width}x${height}`;
      if (drawnAt === size) {
        return;
      }
      if (size === undefined) {
        setLoaded(true);
      } else {
        requestAnimationFrame(() => fit(api));
      }
      size = drawnAt;
    });
  }, [api]);
  useEffect(() => {
    if (api && loaded) {
      api.updateScene({ elements: drawn(elements) });
      fit(api);
    }
  }, [api, loaded, elements]);
  return (
    <div className="min-h-0 min-w-0 flex-1 overflow-hidden rounded-lg border [&_.App-bottom-bar]:hidden!">
      <Excalidraw
        initialData={initial}
        excalidrawAPI={setApi}
        viewModeEnabled
        zenModeEnabled
      />
    </div>
  );
}

const KEYS: Record<string, number> = {
  ArrowLeft: -1,
  PageUp: -1,
  ArrowRight: 1,
  PageDown: 1,
};

export default function Sketch({ slides }: { slides: Slide[] }) {
  const [picked, setPicked] = useState(0);
  const last = slides.length - 1;
  const at = Math.min(picked, last);
  const turn = (by: number) => setPicked(Math.max(0, Math.min(at + by, last)));

  const stage = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    const changed = () =>
      setFullscreen(document.fullscreenElement === stage.current);
    document.addEventListener("fullscreenchange", changed);
    return () => document.removeEventListener("fullscreenchange", changed);
  }, []);
  useEffect(() => {
    if (!fullscreen) {
      return;
    }
    const pressed = (event: KeyboardEvent) => {
      const by = KEYS[event.key];
      if (by !== undefined) {
        event.preventDefault();
        turn(by);
      }
    };
    document.addEventListener("keydown", pressed);
    return () => document.removeEventListener("keydown", pressed);
  });

  const shown = slides[at];
  if (!shown) {
    return (
      <p className="m-0 text-muted-foreground">The sketch has no slides.</p>
    );
  }
  return (
    <section
      ref={stage}
      aria-label={shown.title}
      className="flex min-h-0 flex-1 flex-col gap-3 [&:fullscreen]:bg-card [&:fullscreen]:p-6"
    >
      <div className="flex items-center justify-between gap-2">
        <h3 className="m-0 text-sm font-medium">{shown.title}</h3>
        <Button
          variant="outline"
          onClick={() =>
            void (fullscreen
              ? document.exitFullscreen()
              : stage.current?.requestFullscreen())
          }
        >
          {fullscreen ? <MinimizeIcon /> : <MaximizeIcon />}
          {fullscreen ? "Exit full screen" : "Full screen"}
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 gap-4">
        <aside
          aria-label="Plan"
          className="markdown-view w-1/3 max-w-md shrink-0 overflow-y-auto"
        >
          <MarkdownView markdown={shown.plan} />
        </aside>
        <Canvas elements={shown.elements} />
      </div>
      <div className="flex justify-center gap-2">
        <Button
          variant="outline"
          size="icon"
          aria-label="Previous slide"
          disabled={at === 0}
          onClick={() => turn(-1)}
        >
          <ChevronLeftIcon />
        </Button>
        <Button
          variant="outline"
          size="icon"
          aria-label="Next slide"
          disabled={at === last}
          onClick={() => turn(1)}
        >
          <ChevronRightIcon />
        </Button>
      </div>
    </section>
  );
}
