import { useEffect, useRef } from "react";
import type { Range, Side } from "../../../events/schema.ts";
import {
  attachGutter,
  diffFromPatch,
  EDITOR_THEMES,
  editor,
  languageOf,
  type GutterAction,
} from "./monaco.ts";
import {
  changeBlocks,
  covers,
  diffSides,
  type ChangeBlock,
  numberOn,
  serializePatch,
  type DiffSide,
  type LineSelection,
  type PatchFile,
} from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";

export interface Gutter {
  actions: readonly GutterAction[];
  run(action: GutterAction, lines: LineSelection[]): void;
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

function pickedDecorations(
  file: PatchFile,
  side: DiffSide,
  on: Side,
  ranges: readonly Range[],
): editor.IModelDeltaDecoration[] {
  return side.lines.flatMap((line, index) => {
    if (!line || line.accepted) return [];
    const origin = line.origin ?? line;
    if (!ranges.some((range) => range.side === on && covers(range, file.part, file.path, origin)))
      return [];
    return [
      {
        range: {
          startLineNumber: index + 1,
          startColumn: 1,
          endLineNumber: index + 1,
          endColumn: 1,
        },
        options: { isWholeLine: true, marginClassName: "diff-picked" },
      },
    ];
  });
}

const rangesKey = (ranges: readonly Range[]) =>
  ranges
    .map(({ part, file, side, start, end }) => `${part}:${file}:${side}:${start}-${end}`)
    .join();

function linesOn(
  side: DiffSide,
  on: Side,
  from: number,
  to: number,
  bothSides = false,
): LineSelection | null {
  const picked = side.lines.slice(from - 1, to).filter((line) => !!line);
  const first = picked[0];
  const last = picked.at(-1);
  if (!first || !last) return null;
  return { side: on, start: numberOn(first, on)!, end: numberOn(last, on)!, bothSides };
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
  return linesOn(side, on, selection.startLineNumber, end, bothSides);
}

function blockLines(
  block: ChangeBlock,
  sides: { original: DiffSide; modified: DiffSide },
): LineSelection[] {
  const { original, modified } = block;
  return [
    linesOn(
      sides.original,
      "deletions",
      original.startLineNumber,
      original.endLineNumberExclusive - 1,
    ),
    linesOn(
      sides.modified,
      "additions",
      modified.startLineNumber,
      modified.endLineNumberExclusive - 1,
    ),
  ].filter((lines) => !!lines);
}

export function DiffView({
  file,
  theme,
  sideBySide = false,
  hideUnchanged = false,
  fit = false,
  className,
  gutter,
  picked = [],
}: {
  file: PatchFile;
  theme: ResolvedTheme;
  sideBySide?: boolean;
  hideUnchanged?: boolean;
  fit?: boolean;
  className?: string;
  gutter?: Gutter;
  picked?: readonly Range[];
}) {
  const host = useRef<HTMLDivElement>(null);
  const diff = useRef<editor.IStandaloneDiffEditor>(null);
  const actions = useRef(gutter);
  const view = useRef({ sideBySide, hideUnchanged });
  const shown = useRef(file);
  const pickedLines = useRef(picked);
  const marks = useRef<
    { side: DiffSide; on: Side; collection: editor.IEditorDecorationsCollection }[]
  >([]);
  const scrollTop = useRef(0);
  const content = serializePatch([file]);
  const pickedKey = rangesKey(picked);
  useEffect(() => {
    actions.current = gutter;
    view.current = { sideBySide, hideUnchanged };
    shown.current = file;
    pickedLines.current = picked;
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
      renderGutterMenu: !!actions.current,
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
    const forgetPatch = diffFromPatch(modified, changeBlocks(file));
    current.setModel({ original, modified });
    const restoreScroll = current.onDidUpdateDiff(() => {
      restoreScroll.dispose();
      current.getModifiedEditor().setScrollTop(scrollTop.current);
    });
    const detachGutter = actions.current
      ? attachGutter(current, modified, actions.current.actions, {
          block: (action, block) => actions.current?.run(action, blockLines(block, sides)),
          selection: (action) => {
            const selection = current.getModifiedEditor().getSelection();
            const lines =
              selection &&
              selectedOn(selection, sides.modified, "additions", !view.current.sideBySide);
            if (!lines) return;
            actions.current?.run(action, [lines]);
            current.getModifiedEditor().setPosition(selection.getPosition());
          },
        })
      : undefined;
    const panes = [
      { pane: current.getOriginalEditor(), side: sides.original, on: "deletions" as const },
      { pane: current.getModifiedEditor(), side: sides.modified, on: "additions" as const },
    ];
    marks.current = panes.map(({ pane, side, on }) => ({
      side,
      on,
      collection: pane.createDecorationsCollection(),
    }));
    const subscriptions = panes.map(({ pane, side, on }) => {
      pane.updateOptions({ lineNumbers: lineNumbers(side, on) });
      pane.createDecorationsCollection(gapDecorations(side));
      return pane.onDidContentSizeChange(() => {
        if (!fit || !host.current) return;
        const measured = view.current.sideBySide ? panes : panes.slice(1);
        const height = Math.max(...measured.map((entry) => entry.pane.getContentHeight()));
        host.current.style.height = `${height}px`;
      });
    });
    return () => {
      scrollTop.current = current.getModifiedEditor().getScrollTop();
      restoreScroll.dispose();
      detachGutter?.();
      forgetPatch();
      for (const subscription of subscriptions) subscription.dispose();
      marks.current = [];
      diff.current = null;
      current.dispose();
      original.dispose();
      modified.dispose();
    };
  }, [content, fit]);

  useEffect(() => {
    for (const { side, on, collection } of marks.current)
      collection.set(pickedDecorations(shown.current, side, on, pickedLines.current));
  }, [pickedKey, content, fit]);

  return <div ref={host} className={className} />;
}
