import { useEffect, useImperativeHandle, useRef, type Ref } from "react";
import type { Side } from "../../../events/schema.ts";
import { EDITOR_THEMES, editor, languageOf } from "./monaco.ts";
import {
  diffSides,
  numberOn,
  serializePatch,
  type DiffSide,
  type LineSelection,
  type PatchFile,
} from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";

export interface DiffViewHandle {
  clearSelection(): void;
}

function viewOptions(sideBySide: boolean, hideUnchanged: boolean): editor.IDiffEditorOptions {
  return {
    renderSideBySide: sideBySide,
    hideUnchangedRegions: { enabled: hideUnchanged, contextLineCount: 3 },
  };
}

function lineNumbers(side: DiffSide, on: Side): (lineNumber: number) => string {
  return (lineNumber) => {
    const line = side.lines[lineNumber - 1];
    const number = line && numberOn(line, on);
    return number === undefined ? "" : String(number);
  };
}

function gapDecorations(side: DiffSide): editor.IModelDeltaDecoration[] {
  return side.lines.flatMap((line, index) =>
    line
      ? []
      : [
          {
            range: {
              startLineNumber: index + 1,
              startColumn: 1,
              endLineNumber: index + 1,
              endColumn: 1,
            },
            options: { isWholeLine: true, className: "diff-gap" },
          },
        ],
  );
}

function selectedOn(
  selection: { startLineNumber: number; endLineNumber: number; endColumn: number },
  side: DiffSide,
  on: Side,
  bothSides: boolean,
): LineSelection | null {
  const end =
    selection.endColumn === 1 && selection.endLineNumber > selection.startLineNumber
      ? selection.endLineNumber - 1
      : selection.endLineNumber;
  const picked = side.lines.slice(selection.startLineNumber - 1, end).filter((line) => !!line);
  const first = picked[0];
  const last = picked.at(-1);
  if (!first || !last) return null;
  return { side: on, start: numberOn(first, on)!, end: numberOn(last, on)!, bothSides };
}

export function DiffView({
  file,
  theme,
  sideBySide = false,
  hideUnchanged = false,
  fit = false,
  className,
  onSelect,
  ref,
}: {
  file: PatchFile;
  theme: ResolvedTheme;
  sideBySide?: boolean;
  hideUnchanged?: boolean;
  fit?: boolean;
  className?: string;
  onSelect?: (selection: LineSelection | null) => void;
  ref?: Ref<DiffViewHandle>;
}) {
  const host = useRef<HTMLDivElement>(null);
  const diff = useRef<editor.IStandaloneDiffEditor>(null);
  const select = useRef(onSelect);
  const view = useRef({ sideBySide, hideUnchanged });
  const shown = useRef(file);
  const content = serializePatch([file]);
  useEffect(() => {
    select.current = onSelect;
    view.current = { sideBySide, hideUnchanged };
    shown.current = file;
  });

  useEffect(() => {
    diff.current?.updateOptions(viewOptions(sideBySide, hideUnchanged));
  }, [sideBySide, hideUnchanged]);

  useEffect(() => {
    editor.setTheme(EDITOR_THEMES[theme]);
  }, [theme]);

  useEffect(() => {
    const current = editor.createDiffEditor(host.current!, {
      readOnly: true,
      automaticLayout: true,
      scrollBeyondLastLine: false,
      minimap: { enabled: false },
      renderMarginRevertIcon: false,
      renderGutterMenu: false,
      renderOverviewRuler: !fit,
      useInlineViewWhenSpaceIsLimited: false,
      wordWrap: fit ? "on" : "off",
      scrollbar: { alwaysConsumeMouseWheel: !fit },
      ...viewOptions(view.current.sideBySide, view.current.hideUnchanged),
    });
    diff.current = current;
    const file = shown.current;
    const sides = diffSides(file);
    const language = languageOf(file.path);
    const original = editor.createModel(sides.original.text, language);
    const modified = editor.createModel(sides.modified.text, language);
    current.setModel({ original, modified });
    const panes = [
      { pane: current.getOriginalEditor(), side: sides.original, on: "deletions" as const },
      { pane: current.getModifiedEditor(), side: sides.modified, on: "additions" as const },
    ];
    let active: Side | undefined;
    const subscriptions = panes.flatMap(({ pane, side, on }) => {
      pane.updateOptions({ lineNumbers: lineNumbers(side, on) });
      pane.createDecorationsCollection(gapDecorations(side));
      return [
        pane.onDidChangeCursorSelection(({ selection }) => {
          if (selection.isEmpty()) {
            if (active !== on) return;
            active = undefined;
            select.current?.(null);
            return;
          }
          active = on;
          for (const other of panes)
            if (other.on !== on) {
              const position = other.pane.getPosition();
              if (position) other.pane.setPosition(position);
            }
          select.current?.(
            selectedOn(selection, side, on, on === "additions" && !view.current.sideBySide),
          );
        }),
        pane.onDidContentSizeChange(() => {
          if (!fit || !host.current) return;
          const height = Math.max(...panes.map((entry) => entry.pane.getContentHeight()));
          host.current.style.height = `${height}px`;
        }),
      ];
    });
    return () => {
      for (const subscription of subscriptions) subscription.dispose();
      diff.current = null;
      current.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [content, fit]);

  useImperativeHandle(ref, () => ({
    clearSelection() {
      const current = diff.current;
      if (!current) return;
      for (const pane of [current.getOriginalEditor(), current.getModifiedEditor()]) {
        const position = pane.getPosition();
        if (position) pane.setPosition(position);
      }
    },
  }));

  return <div ref={host} className={className} />;
}
