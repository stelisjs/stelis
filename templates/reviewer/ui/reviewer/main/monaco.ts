import "monaco-editor/features/codicon/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/find/register";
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
import { ContextKeyExpr } from "monaco-editor/platform/contextkey/common/contextkey.js";
import type { ChangeBlock } from "../shared/patch-model.ts";
import type { ResolvedTheme } from "../shared/theme.ts";

const patchBlocks = new Map<string, ChangeBlock[]>();

const lineEnd = (lines: string[], line: number) => lines[line - 1]!.length + 1;

function wholeLine(lines: string[], line: number): Range {
  if (line < lines.length) return new Range(line, 1, line + 1, 1);
  return new Range(line, 1, line, lineEnd(lines, line));
}

function pointBefore(lines: string[], line: number): Range {
  if (line <= lines.length) return new Range(line, 1, line, 1);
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
  if (before === after) return undefined;
  let prefix = 0;
  while (prefix < before.length && before[prefix] === after[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < before.length - prefix &&
    suffix < after.length - prefix &&
    before.at(-1 - suffix) === after.at(-1 - suffix)
  )
    suffix++;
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
    if (part)
      inner.push(
        new RangeMapping(
          new Range(from, part[0], from, part[1]),
          new Range(to, part[0], to, part[2]),
        ),
      );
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
if (StandaloneServices.get(IDiffProviderFactoryService) !== diffProviders)
  throw new Error("Monaco started its services before the patch diff provider was installed.");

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

export type GutterAction = "done" | "ask" | "add" | "return";

export interface GutterHandlers {
  block(action: GutterAction, block: ChangeBlock): void;
  selection(action: GutterAction): void;
}

interface GutterContext {
  mapping: ChangeBlock;
  modifiedUri: { toString(): string };
}

const ITEMS: Record<GutterAction, { block: string; selection: string; icon: string }> = {
  done: { block: "Mark done", selection: "Mark selected lines done", icon: "check" },
  ask: { block: "Ask the agent", selection: "Ask the agent about selected lines", icon: "comment" },
  add: { block: "Add selection", selection: "Add selection", icon: "layers" },
  return: {
    block: "Return to review",
    selection: "Return selected lines to review",
    icon: "discard",
  },
};
const gutterKey = (action: GutterAction) => `reviewer.gutter.${action}`;
const gutters = new Map<string, GutterHandlers>();

(Object.keys(ITEMS) as GutterAction[]).forEach((action, order) => {
  const { block, selection, icon } = ITEMS[action];
  const toolbars = [
    {
      menu: MenuId.DiffEditorHunkToolbar,
      id: `reviewer.${action}.block`,
      title: block,
      icon,
      run: (context: GutterContext) =>
        gutters.get(context.modifiedUri.toString())?.block(action, context.mapping),
    },
    {
      menu: MenuId.DiffEditorSelectionToolbar,
      id: `reviewer.${action}.selection`,
      title: selection,
      icon: `${icon}~selection`,
      run: (context: GutterContext) =>
        gutters.get(context.modifiedUri.toString())?.selection(action),
    },
  ];
  for (const { menu, id, title, icon, run } of toolbars) {
    CommandsRegistry.registerCommand<GutterContext>(id, (_, context) => run(context));
    MenuRegistry.appendMenuItem(menu, {
      command: { id, title, icon: { id: icon } },
      group: "primary",
      order,
      when: ContextKeyExpr.equals(gutterKey(action), "on"),
    });
  }
});

interface DiffEditorInternals {
  _contextKeyService: { createKey(key: string, value: string): unknown };
}

function setDiffEditorKey(diff: editor.IStandaloneDiffEditor, key: string, value: string) {
  (diff as unknown as DiffEditorInternals)._contextKeyService.createKey(key, value);
}

export function attachGutter(
  diff: editor.IStandaloneDiffEditor,
  modified: editor.ITextModel,
  actions: readonly GutterAction[],
  handlers: GutterHandlers,
): () => void {
  for (const action of actions) setDiffEditorKey(diff, gutterKey(action), "on");
  const key = modified.uri.toString();
  gutters.set(key, handlers);
  return () => gutters.delete(key);
}

export { editor };
