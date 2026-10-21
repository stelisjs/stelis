import { useEffect, useRef } from "react";
import type { Range, Side } from "../../../events/schema.ts";
import {
  attachDefinitionClicks,
  attachGutter,
  diffFromPatch,
  EDITOR_THEMES,
  editor,
  languageOf,
  type DefinitionClick,
  type GutterAction,
} from "./monaco.ts";
import {
  changeBlocks,
  covers,
  diffSides,
  type ChangeBlock,
  type LineSpan,
  numberOn,
  serializePatch,
  type DiffSide,
  type LineSelection,
  type PatchFile,
  type PatchLine,
} from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";

export interface Focus {
  side: Side;
  start: number;
  end: number;
  shown: number;
}

export interface Gutter {
  status(lines: LineSelection[]): { undone: boolean; done: boolean };
  run(action: GutterAction, lines: LineSelection[]): void;
}

function selectionActions({ undone, done }: { undone: boolean; done: boolean }): GutterAction[] {
  if (done && !undone) return ["return"];
  return [
    ...(undone ? (["done"] as const) : []),
    ...(done ? (["return"] as const) : []),
    "ask",
    "add",
  ];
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

function rangeDecorations(
  file: PatchFile,
  side: DiffSide,
  on: Side,
  ranges: readonly Range[],
  options: editor.IModelDecorationOptions,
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
        options: { isWholeLine: true, ...options },
      },
    ];
  });
}

function focusedRanges(file: PatchFile, focus: Focus | undefined): Range[] {
  if (!focus) return [];
  const { side, start, end } = focus;
  return [{ part: file.part, file: file.path, side, start, end, lines: [] }];
}

const rangesKey = (ranges: readonly Range[]) =>
  ranges
    .map(({ part, file, side, start, end }) => `${part}:${file}:${side}:${start}-${end}`)
    .join();

function focusRows(side: DiffSide, { side: on, start, end }: Focus): number[] {
  return side.lines.flatMap((line, index) => {
    const number = line && numberOn(line, on);
    return number !== undefined && number >= start && number <= end ? [index + 1] : [];
  });
}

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

const emptyAt = (line: number): LineSpan => ({
  startLineNumber: line,
  endLineNumberExclusive: line,
});

function rowsOf({ original, modified }: ChangeBlock, sideBySide: boolean): ChangeBlock[] {
  const removed = original.endLineNumberExclusive - original.startLineNumber;
  const added = modified.endLineNumberExclusive - modified.startLineNumber;
  const row = (span: LineSpan, index: number, count: number): LineSpan =>
    index < count
      ? {
          startLineNumber: span.startLineNumber + index,
          endLineNumberExclusive: span.startLineNumber + index + 1,
        }
      : emptyAt(span.endLineNumberExclusive);
  const rows = (count: number, at: (index: number) => ChangeBlock) =>
    Array.from({ length: count }, (_, index) => at(index));
  if (sideBySide)
    return rows(Math.max(removed, added), (index) => ({
      original: row(original, index, removed),
      modified: row(modified, index, added),
    }));
  return [
    ...rows(removed, (index) => ({
      original: row(original, index, removed),
      modified: emptyAt(modified.startLineNumber),
    })),
    ...rows(added, (index) => ({
      original: emptyAt(original.endLineNumberExclusive),
      modified: row(modified, index, added),
    })),
  ];
}

type Status = "done" | "undone";

function segmentsOf(
  block: ChangeBlock,
  sideBySide: boolean,
  statusOf: (row: ChangeBlock) => Status | undefined,
): { part: ChangeBlock; status: Status }[] {
  const segments: { part: ChangeBlock; status: Status | undefined }[] = [];
  for (const row of rowsOf(block, sideBySide)) {
    const status = statusOf(row);
    const last = segments.at(-1);
    if (!last || (status && last.status && status !== last.status)) {
      segments.push({ part: row, status });
      continue;
    }
    last.part = {
      original: {
        ...last.part.original,
        endLineNumberExclusive: row.original.endLineNumberExclusive,
      },
      modified: {
        ...last.part.modified,
        endLineNumberExclusive: row.modified.endLineNumberExclusive,
      },
    };
    last.status ??= status;
  }
  return segments.filter(
    (segment): segment is { part: ChangeBlock; status: Status } => !!segment.status,
  );
}

const changedLines = (side: DiffSide, { startLineNumber, endLineNumberExclusive }: LineSpan) =>
  side.lines
    .slice(startLineNumber - 1, endLineNumberExclusive - 1)
    .filter((line): line is PatchLine => !!line && !line.accepted);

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
  done = [],
  focus,
  onDefinition,
}: {
  file: PatchFile;
  theme: ResolvedTheme;
  sideBySide?: boolean;
  hideUnchanged?: boolean;
  fit?: boolean;
  className?: string;
  gutter?: Gutter;
  picked?: readonly Range[];
  done?: readonly Range[];
  focus?: Focus;
  onDefinition?: (side: Side, click: DefinitionClick) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const diff = useRef<editor.IStandaloneDiffEditor>(null);
  const actions = useRef(gutter);
  const definition = useRef(onDefinition);
  const view = useRef({ sideBySide, hideUnchanged });
  const shown = useRef(file);
  const pickedLines = useRef(picked);
  const doneLines = useRef(done);
  const refreshDone = useRef<() => void>(undefined);
  const focused = useRef(focus);
  const revealFocus = useRef<() => boolean>(undefined);
  const marks = useRef<
    { side: DiffSide; on: Side; collection: editor.IEditorDecorationsCollection }[]
  >([]);
  const scrollTop = useRef(0);
  const content = serializePatch([file]);
  const pickedKey = rangesKey(picked);
  const doneKey = rangesKey(done);
  const focusKey = focus ? `${focus.side}:${focus.start}-${focus.end}:${focus.shown}` : "";
  useEffect(() => {
    actions.current = gutter;
    definition.current = onDefinition;
    view.current = { sideBySide, hideUnchanged };
    shown.current = file;
    pickedLines.current = picked;
    doneLines.current = done;
    focused.current = focus;
  });

  useEffect(() => {
    diff.current?.updateOptions(viewOptions(sideBySide, hideUnchanged));
    refreshDone.current?.();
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
    const blocks = changeBlocks(file);
    const forgetPatch = diffFromPatch(modified, blocks);
    current.setModel({ original, modified });
    revealFocus.current = () => {
      const target = focused.current;
      const rows = target
        ? focusRows(target.side === "additions" ? sides.modified : sides.original, target)
        : [];
      const first = rows[0];
      if (!target || first === undefined) return false;
      if (target.side === "additions" || view.current.sideBySide) {
        const pane =
          target.side === "additions" ? current.getModifiedEditor() : current.getOriginalEditor();
        pane.revealLinesNearTop(first, rows.at(-1)!);
        return true;
      }
      const removed = sides.original.lines[first - 1]!;
      const below = sides.modified.lines.findIndex(
        (line) => line?.newNo !== undefined && line.newNo >= removed.newAt,
      );
      current
        .getModifiedEditor()
        .revealLineNearTop(below === -1 ? sides.modified.lines.length : below + 1);
      return true;
    };
    const restoreScroll = current.onDidUpdateDiff(() => {
      restoreScroll.dispose();
      if (!revealFocus.current?.()) current.getModifiedEditor().setScrollTop(scrollTop.current);
    });
    const selectedLines = () => {
      const selection = current.getModifiedEditor().getSelection();
      return (
        selection && selectedOn(selection, sides.modified, "additions", !view.current.sideBySide)
      );
    };
    const gutter = actions.current
      ? attachGutter(current, {
          sideBySide: () => view.current.sideBySide,
          selectionActions: () => {
            const lines = selectedLines();
            return lines && actions.current
              ? selectionActions(actions.current.status([lines]))
              : [];
          },
          selection: (action) => {
            const selection = current.getModifiedEditor().getSelection();
            const lines = selectedLines();
            if (!selection || !lines) return;
            actions.current?.run(action, [lines]);
            current.getModifiedEditor().setPosition(selection.getPosition());
          },
        })
      : undefined;
    const isDone = (line: PatchLine, on: Side) =>
      doneLines.current.some(
        (range) => range.side === on && covers(range, file.part, file.path, line.origin ?? line),
      );
    const statusOf = ({ original, modified }: ChangeBlock): Status | undefined => {
      const states = [
        ...changedLines(sides.original, original).map((line) => isDone(line, "deletions")),
        ...changedLines(sides.modified, modified).map((line) => isDone(line, "additions")),
      ];
      if (!states.length) return undefined;
      return states.every(Boolean) ? "done" : "undone";
    };
    const showSegments = () =>
      gutter?.show(
        blocks.flatMap((block) =>
          segmentsOf(block, view.current.sideBySide, statusOf).map(({ part, status }) => ({
            block,
            part,
            always: status === "done" ? (["return"] as const) : [],
            pointed: status === "undone" ? (["done", "ask", "add"] as const) : [],
            run: (action: GutterAction) => actions.current?.run(action, blockLines(part, sides)),
          })),
        ),
      );
    const removedDone = (block: ChangeBlock) => {
      const { startLineNumber, endLineNumberExclusive } = block.original;
      return sides.original.lines
        .slice(startLineNumber - 1, endLineNumberExclusive - 1)
        .every((line) => line && isDone(line, "deletions"));
    };
    const removals = blocks.filter(
      (block) => block.original.endLineNumberExclusive > block.original.startLineNumber,
    );
    const pane = current.getModifiedEditor().getDomNode()!;
    const markRemovedZones = () => {
      const zones = [
        ".view-zones > .line-delete",
        ".margin-view-zones > .inline-deleted-margin-view-zone",
      ];
      for (const selector of zones) {
        const nodes = pane.querySelectorAll(selector);
        if (nodes.length !== removals.length) continue;
        removals.forEach((block, index) =>
          nodes[index]!.classList.toggle("diff-done", removedDone(block)),
        );
      }
    };
    const zoneWatch = new MutationObserver(markRemovedZones);
    for (const container of pane.querySelectorAll(".view-zones, .margin-view-zones"))
      zoneWatch.observe(container, { childList: true });
    refreshDone.current = () => {
      showSegments();
      markRemovedZones();
    };
    showSegments();
    const panes = [
      { pane: current.getOriginalEditor(), side: sides.original, on: "deletions" as const },
      { pane: current.getModifiedEditor(), side: sides.modified, on: "additions" as const },
    ];
    const unlinks = definition.current
      ? panes.map(({ pane, side, on }) =>
          attachDefinitionClicks(pane, (click) => {
            const line = side.lines[click.line - 1];
            const number = line && numberOn(line.origin ?? line, on);
            if (number !== undefined) definition.current?.(on, { ...click, line: number });
          }),
        )
      : [];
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
      revealFocus.current = undefined;
      zoneWatch.disconnect();
      refreshDone.current = undefined;
      gutter?.detach();
      for (const unlink of unlinks) unlink();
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
      collection.set([
        ...rangeDecorations(shown.current, side, on, doneLines.current, {
          className: "diff-done",
          marginClassName: "diff-done",
        }),
        ...rangeDecorations(shown.current, side, on, pickedLines.current, {
          marginClassName: "diff-picked",
        }),
        ...rangeDecorations(
          shown.current,
          side,
          on,
          focusedRanges(shown.current, focused.current),
          {
            className: "diff-guided",
            marginClassName: "diff-guided",
          },
        ),
      ]);
    refreshDone.current?.();
  }, [pickedKey, doneKey, focusKey, content, fit]);

  useEffect(() => {
    if (focusKey) revealFocus.current?.();
  }, [focusKey]);

  return <div ref={host} className={className} />;
}
