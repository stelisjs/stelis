import "monaco-editor/features/codicon/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/find/register";
import "monaco-editor/features/hover/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { editor, languages, Range } from "monaco-editor/editor";
import { IDiffProviderFactoryService } from "monaco-editor/editor/browser/widget/diffEditor/diffProviderFactoryService.js";
import { LineRange } from "monaco-editor/editor/common/core/ranges/lineRange.js";
import {
  DetailedLineRangeMapping,
  RangeMapping,
} from "monaco-editor/editor/common/diff/rangeMapping.js";
import { StandaloneServices } from "monaco-editor/editor/standalone/browser/standaloneServices.js";
import { MenuId, MenuRegistry } from "monaco-editor/platform/actions/common/actions.js";
import { CommandsRegistry } from "monaco-editor/platform/commands/common/commands.js";
import { variablePattern, type Breakpoint } from "../../../events/schema.ts";
import type { BreakpointMark } from "../guides/Guide.tsx";
import type { ChangeBlock, GutterChange, LineSpan } from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";

const patchBlocks = new Map<string, ChangeBlock[]>();

const lineEnd = (lines: string[], line: number) => lines[line - 1]!.length + 1;

function wholeLine(lines: string[], line: number): Range {
  if (line < lines.length) {
    return new Range(line, 1, line + 1, 1);
  }
  return new Range(line, 1, line, lineEnd(lines, line));
}

function pointBefore(lines: string[], line: number): Range {
  if (line <= lines.length) {
    return new Range(line, 1, line, 1);
  }
  const last = lines.length;
  return new Range(last, lineEnd(lines, last), last, lineEnd(lines, last));
}

function wholeLines(
  original: LineRange,
  modified: LineRange,
  originalLines: string[],
  modifiedLines: string[],
): RangeMapping[] {
  return [
    ...lineNumbers(original).map(
      (line) =>
        new RangeMapping(
          wholeLine(originalLines, line),
          pointBefore(modifiedLines, modified.startLineNumber),
        ),
    ),
    ...lineNumbers(modified).map(
      (line) =>
        new RangeMapping(
          pointBefore(originalLines, original.startLineNumber),
          wholeLine(modifiedLines, line),
        ),
    ),
  ];
}

function lineNumbers(range: LineRange): number[] {
  return Array.from(
    { length: range.endLineNumberExclusive - range.startLineNumber },
    (_, index) => range.startLineNumber + index,
  );
}

function changedPart(before: string, after: string): [number, number, number] | undefined {
  if (before === after) {
    return undefined;
  }
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) {
    prefix++;
  }
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before.at(-1 - suffix) === after.at(-1 - suffix)
  ) {
    suffix++;
  }
  return [prefix + 1, before.length - suffix + 1, after.length - suffix + 1];
}

function blockDiff(
  { original, modified }: ChangeBlock,
  originalLines: string[],
  modifiedLines: string[],
): DetailedLineRangeMapping {
  const deleted = original.endLineNumberExclusive - original.startLineNumber;
  const added = modified.endLineNumberExclusive - modified.startLineNumber;
  const paired = Math.min(deleted, added);
  const inner: RangeMapping[] = [];
  for (let i = 0; i < paired; i++) {
    const from = original.startLineNumber + i;
    const to = modified.startLineNumber + i;
    const part = changedPart(originalLines[from - 1]!, modifiedLines[to - 1]!);
    if (part) {
      inner.push(
        new RangeMapping(
          new Range(from, part[0], from, part[1]),
          new Range(to, part[0], to, part[2]),
        ),
      );
    }
  }
  inner.push(
    ...wholeLines(
      new LineRange(original.startLineNumber + paired, original.endLineNumberExclusive),
      new LineRange(modified.startLineNumber + paired, modified.endLineNumberExclusive),
      originalLines,
      modifiedLines,
    ),
  );
  return new DetailedLineRangeMapping(
    new LineRange(original.startLineNumber, original.endLineNumberExclusive),
    new LineRange(modified.startLineNumber, modified.endLineNumberExclusive),
    inner,
  );
}

const patchDiffs = {
  onDidChange: () => ({ dispose() {} }),
  computeDiff: async (original: editor.ITextModel, modified: editor.ITextModel) => {
    const blocks = patchBlocks.get(modified.uri.toString()) ?? [];
    const originalLines = original.getLinesContent();
    const modifiedLines = modified.getLinesContent();
    return {
      identical: blocks.length === 0,
      quitEarly: false,
      moves: [],
      changes: blocks.map((block) => blockDiff(block, originalLines, modifiedLines)),
    };
  },
};
const diffProviders = { createDiffProvider: () => patchDiffs };

StandaloneServices.initialize({ diffProviderFactoryService: diffProviders });
if (StandaloneServices.get(IDiffProviderFactoryService) !== diffProviders) {
  throw new Error("Monaco started its services before the patch diff provider was installed.");
}

export function diffFromPatch(modified: editor.ITextModel, blocks: ChangeBlock[]): () => void {
  const key = modified.uri.toString();
  patchBlocks.set(key, blocks);
  return () => patchBlocks.delete(key);
}

self.MonacoEnvironment = {
  getWorker: () => new Worker(new URL("./editor.worker.ts", import.meta.url), { type: "module" }),
};

editor.defineTheme("reviewer-dark", {
  base: "vs-dark",
  inherit: true,
  rules: [],
  colors: { "editor.background": "#0d1117" },
});

export const EDITOR_THEMES: Record<ResolvedTheme, string> = { light: "vs", dark: "reviewer-dark" };

export function languageOf(path: string): string | undefined {
  const name = path.split("/").at(-1)!.toLowerCase();
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot) : undefined;
  return languages
    .getLanguages()
    .find(
      (language) =>
        language.filenames?.some((filename) => filename.toLowerCase() === name) ||
        (extension !== undefined && language.extensions?.includes(extension)),
    )?.id;
}

export type GutterAction = "done" | "return" | "ask" | "add";

const ITEMS: Record<GutterAction, { block: string; selection: string; icon: string }> = {
  done: { block: "Mark done", selection: "Mark selected lines done", icon: "check" },
  return: {
    block: "Return to review",
    selection: "Return selected lines to review",
    icon: "discard",
  },
  ask: { block: "Ask the agent", selection: "Ask the agent about selected lines", icon: "comment" },
  add: { block: "Add selection", selection: "Add selection", icon: "layers" },
};

CommandsRegistry.registerCommand("reviewer.gutter", () => {});
MenuRegistry.appendMenuItem(MenuId.DiffEditorHunkToolbar, {
  command: { id: "reviewer.gutter", title: "Review", icon: { id: "blank" } },
  group: "primary",
});

export interface GutterSegment {
  block: ChangeBlock;
  part: ChangeBlock;
  always: readonly GutterAction[];
  pointed: readonly GutterAction[];
  run(action: GutterAction): void;
}

export interface AttachedGutter {
  show(segments: readonly GutterSegment[]): void;
  detach(): void;
}

const BUTTON_HEIGHT = 20;

const isEmpty = ({ startLineNumber, endLineNumberExclusive }: LineSpan) =>
  startLineNumber === endLineNumberExclusive;

export function attachGutter(
  diff: editor.IStandaloneDiffEditor,
  handlers: {
    sideBySide(): boolean;
    selectionActions(): readonly GutterAction[];
    selection(action: GutterAction): void;
  },
): AttachedGutter {
  const pane = diff.getModifiedEditor();
  const root = diff.getContainerDomNode();
  const layer = document.createElement("div");
  layer.className = "gutter-buttons";
  let segments: readonly GutterSegment[] = [];
  let pointed: GutterSegment | undefined;
  let mouseY: number | undefined;
  let overStack = false;

  const lineSpan = (target: editor.ICodeEditor, lines: LineSpan) => ({
    top: target.getTopForLineNumber(lines.startLineNumber),
    bottom: target.getBottomForLineNumber(lines.endLineNumberExclusive - 1),
  });
  const zoneSpan = ({ original, modified }: ChangeBlock, removed: LineSpan) => {
    const lines = pane.getModel()?.getLineCount() ?? 0;
    const at = modified.startLineNumber;
    const top =
      at <= lines ? pane.getTopForLineNumber(at, true) : pane.getBottomForLineNumber(lines);
    const bottom = at <= lines ? pane.getTopForLineNumber(at) : pane.getContentHeight();
    const row = (bottom - top) / (original.endLineNumberExclusive - original.startLineNumber);
    return {
      top: top + row * (removed.startLineNumber - original.startLineNumber),
      bottom: top + row * (removed.endLineNumberExclusive - original.startLineNumber),
    };
  };
  const segmentSpan = ({ block, part }: GutterSegment) => {
    const spans = [
      ...(isEmpty(part.original)
        ? []
        : [
            handlers.sideBySide()
              ? lineSpan(diff.getOriginalEditor(), part.original)
              : zoneSpan(block, part.original),
          ]),
      ...(isEmpty(part.modified) ? [] : [lineSpan(pane, part.modified)]),
    ];
    return {
      top: Math.min(...spans.map((span) => span.top)),
      bottom: Math.max(...spans.map((span) => span.bottom)),
    };
  };
  const selectionSpan = ({ startLineNumber, endLineNumber, endColumn }: Range) => {
    const last =
      endColumn === 1 && endLineNumber > startLineNumber ? endLineNumber - 1 : endLineNumber;
    return {
      top: pane.getTopForLineNumber(startLineNumber),
      bottom: pane.getBottomForLineNumber(last),
    };
  };
  const pointedSegment = () => {
    if (overStack && pointed && segments.includes(pointed)) {
      return pointed;
    }
    const position = pane.getPosition();
    const y =
      mouseY !== undefined
        ? mouseY - pane.getDomNode()!.getBoundingClientRect().top + pane.getScrollTop()
        : position && pane.getTopForLineNumber(position.lineNumber);
    if (y === undefined || y === null) {
      return undefined;
    }
    return segments.find((segment) => {
      const { top, bottom } = segmentSpan(segment);
      return y >= top && y < bottom;
    });
  };
  const button = (title: string, icon: string, run: () => void) => {
    const node = document.createElement("button");
    node.type = "button";
    node.className = `codicon codicon-${icon}`;
    node.title = title;
    node.setAttribute("aria-label", title);
    node.addEventListener("click", run);
    return node;
  };
  const item = (
    { top, bottom }: { top: number; bottom: number },
    active: boolean,
    buttons: HTMLButtonElement[],
  ) => {
    const scrollTop = pane.getScrollTop();
    const height = pane.getLayoutInfo().height;
    if (bottom < scrollTop || top > scrollTop + height || !buttons.length) {
      return [];
    }
    const node = document.createElement("div");
    node.className = active ? "gutter-buttons-item pointed" : "gutter-buttons-item";
    node.style.top = `${top - scrollTop}px`;
    node.style.height = `${bottom - top}px`;
    const size = buttons.length * BUTTON_HEIGHT;
    const middle = (top + bottom - size) / 2;
    const low = Math.max(top, scrollTop);
    const high = Math.min(bottom, scrollTop + height) - size;
    const stack = document.createElement("div");
    stack.className = "gutter-buttons-stack";
    stack.style.top = `${(low <= high ? Math.min(Math.max(middle, low), high) : middle) - top}px`;
    stack.append(...buttons);
    node.append(stack);
    return [node];
  };
  const segmentItem = (segment: GutterSegment) => {
    const actions = [...segment.always, ...(segment === pointed ? segment.pointed : [])];
    return item(
      segmentSpan(segment),
      segment === pointed,
      actions.map((action) =>
        button(ITEMS[action].block, ITEMS[action].icon, () => segment.run(action)),
      ),
    );
  };
  const selectionItem = (selection: Range) =>
    item(
      selectionSpan(selection),
      true,
      handlers
        .selectionActions()
        .map((action) =>
          button(ITEMS[action].selection, ITEMS[action].icon, () => handlers.selection(action)),
        ),
    );
  const render = () => {
    if (!layer.isConnected) {
      root.querySelector(".monaco-diff-editor > .gutter")?.append(layer);
    }
    const selection = pane.getSelection();
    pointed = pointedSegment();
    layer.replaceChildren(
      ...(selection && !selection.isEmpty()
        ? selectionItem(selection)
        : segments.flatMap(segmentItem)),
    );
  };
  const follow = (event: MouseEvent) => {
    mouseY = event.clientY;
    overStack = event.target instanceof Element && !!event.target.closest(".gutter-buttons-stack");
    if (pointedSegment() !== pointed) {
      render();
    }
  };
  const leave = () => {
    mouseY = undefined;
    overStack = false;
    if (pointedSegment() !== pointed) {
      render();
    }
  };
  root.addEventListener("mousemove", follow);
  root.addEventListener("mouseleave", leave);
  const subscriptions = [
    pane.onDidScrollChange(render),
    pane.onDidLayoutChange(render),
    pane.onDidChangeViewZones(render),
    pane.onDidContentSizeChange(render),
    pane.onDidChangeCursorSelection(render),
    diff.onDidUpdateDiff(render),
  ];
  return {
    show: (next) => {
      segments = next;
      render();
    },
    detach: () => {
      for (const subscription of subscriptions) {
        subscription.dispose();
      }
      root.removeEventListener("mousemove", follow);
      root.removeEventListener("mouseleave", leave);
      layer.remove();
    },
  };
}

const LINK_KEY = /Mac|iPhone|iPad/.test(navigator.platform) ? "metaKey" : "ctrlKey";

export interface DefinitionClick {
  word: string;
  line: number;
  column: number;
}

export function attachDefinitionClicks(
  pane: editor.ICodeEditor,
  open: (click: DefinitionClick) => void,
): () => void {
  const link = pane.createDecorationsCollection();
  const wordAt = ({ target, event }: editor.IEditorMouseEvent) => {
    const { position } = target;
    if (!event[LINK_KEY] || target.type !== editor.MouseTargetType.CONTENT_TEXT || !position) {
      return null;
    }
    const found = pane.getModel()?.getWordAtPosition(position);
    if (!found) {
      return null;
    }
    const { lineNumber, column } = position;
    return {
      click: { word: found.word, line: lineNumber, column },
      range: new Range(lineNumber, found.startColumn, lineNumber, found.endColumn),
    };
  };
  const subscriptions = [
    pane.onMouseMove((event) => {
      const found = wordAt(event);
      link.set(
        found ? [{ range: found.range, options: { inlineClassName: "definition-link" } }] : [],
      );
    }),
    pane.onMouseLeave(() => link.clear()),
    pane.onKeyUp(() => link.clear()),
    pane.onMouseDown((event) => {
      const found = event.event.leftButton && wordAt(event);
      if (!found) {
        return;
      }
      event.event.preventDefault();
      link.clear();
      open(found.click);
    }),
  ];
  return () => {
    for (const subscription of subscriptions) {
      subscription.dispose();
    }
    link.clear();
  };
}

const fenced = (language: string | undefined, text: string) =>
  ["```" + (language ?? ""), text, "```"].join("\n");

export function gutterDecorations(
  model: editor.ITextModel,
  changes: readonly GutterChange[],
): editor.IModelDeltaDecoration[] {
  const last = model.getLineCount();
  const classes = new Map<number, string[]>();
  for (const { line, kind } of changes) {
    const at = Math.min(line, last);
    const names = classes.get(at) ?? [];
    names.push(
      kind === "added" ? "gutter-added" : line > last ? "gutter-deleted after" : "gutter-deleted",
    );
    classes.set(at, names);
  }
  return [...classes].map(([line, names]) => ({
    range: new Range(line, 1, line, 1),
    options: { linesDecorationsClassName: names.join(" ") },
  }));
}

export function breakpointDecorations(
  model: editor.ITextModel,
  { line, variables }: Breakpoint,
  marks: readonly BreakpointMark[],
  language: string | undefined,
): editor.IModelDeltaDecoration[] {
  const paused: editor.IModelDeltaDecoration = {
    range: new Range(line, 1, line, 1),
    options: { isWholeLine: true, className: "breakpoint-line" },
  };
  const glyphs = marks.map((mark): editor.IModelDeltaDecoration => ({
    range: new Range(mark.line, 1, mark.line, 1),
    options: {
      glyphMarginClassName: mark.line === line ? "breakpoint-glyph current" : "breakpoint-glyph",
      glyphMarginHoverMessage: {
        value:
          mark.line === line
            ? `Paused at breakpoint ${mark.index + 1}: ${mark.title}`
            : `Breakpoint ${mark.index + 1}: ${mark.title}. Click to jump there.`,
      },
    },
  }));
  if (!variables.length) {
    return [paused, ...glyphs];
  }
  const pattern = variablePattern(
    variables.map((variable) => variable.name),
    "g",
  );
  const valueOf = new Map(variables.map(({ name, value }) => [name, value]));
  const values = model.getLinesContent().flatMap((content, index) =>
    [...content.matchAll(pattern)].map((match): editor.IModelDeltaDecoration => ({
      range: new Range(index + 1, match.index + 1, index + 1, match.index + 1 + match[0].length),
      options: {
        inlineClassName: "debug-variable",
        hoverMessage: { value: fenced(language, `${match[0]} = ${valueOf.get(match[0])}`) },
      },
    })),
  );
  return [paused, ...glyphs, ...values];
}

export { editor };
