import { Crepe } from "@milkdown/crepe";
import "@milkdown/crepe/theme/common/style.css";
import "@milkdown/crepe/theme/nord.css";
import { Milkdown, MilkdownProvider, useEditor } from "@milkdown/react";
import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Sketches } from "../../events/schema.ts";

const SketchFigure = lazy(() => import("./SketchFigure.tsx"));

const SLOT = "markdown-sketch";

function sketchSlot(language: string, content: string): HTMLElement | null {
  if (language !== "excalidraw") {
    return null;
  }
  const slot = document.createElement("div");
  slot.className = SLOT;
  slot.dataset["sketch"] = content.trim();
  return slot;
}

function Surface({
  markdown,
  sketched,
}: {
  markdown: string;
  sketched: boolean;
}) {
  useEditor(
    (root) =>
      new Crepe({
        root,
        defaultValue: markdown,
        features: {
          [Crepe.Feature.BlockEdit]: false,
          [Crepe.Feature.Toolbar]: false,
          [Crepe.Feature.LinkTooltip]: false,
          [Crepe.Feature.Placeholder]: false,
          [Crepe.Feature.Cursor]: false,
          [Crepe.Feature.ImageBlock]: false,
          [Crepe.Feature.Latex]: false,
        },
        featureConfigs: sketched
          ? { [Crepe.Feature.CodeMirror]: { renderPreview: sketchSlot } }
          : undefined,
      }).setReadonly(true),
    [markdown, sketched],
  );
  return <Milkdown />;
}

const slotKeys = new WeakMap<Element, string>();
let slotCount = 0;

const keyOf = (slot: Element) => {
  let key = slotKeys.get(slot);
  if (key === undefined) {
    key = String(++slotCount);
    slotKeys.set(slot, key);
  }
  return key;
};

function SketchedSurface({
  markdown,
  sketches,
}: {
  markdown: string;
  sketches: Sketches;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [slots, setSlots] = useState<HTMLElement[]>([]);
  useEffect(() => {
    const element = root.current;
    if (!element) {
      return;
    }
    const collect = () => {
      const found = [...element.querySelectorAll<HTMLElement>(`.${SLOT}`)];
      setSlots((before) =>
        before.length === found.length &&
        before.every((slot, at) => slot === found[at])
          ? before
          : found,
      );
    };
    const observer = new MutationObserver(collect);
    observer.observe(element, { childList: true, subtree: true });
    collect();
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={root}>
      <Surface markdown={markdown} sketched />
      {slots.map((slot) => {
        const name = slot.dataset["sketch"] ?? "";
        return createPortal(
          <Suspense>
            <SketchFigure
              name={name}
              elements={
                Object.hasOwn(sketches, name) ? sketches[name] : undefined
              }
            />
          </Suspense>,
          slot,
          keyOf(slot),
        );
      })}
    </div>
  );
}

export function MarkdownView({
  markdown,
  sketches,
}: {
  markdown: string;
  sketches?: Sketches;
}) {
  return (
    <MilkdownProvider>
      {sketches ? (
        <SketchedSurface markdown={markdown} sketches={sketches} />
      ) : (
        <Surface markdown={markdown} sketched={false} />
      )}
    </MilkdownProvider>
  );
}
