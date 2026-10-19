declare module "monaco-editor/platform/actions/common/actions.js" {
  export const MenuId: { DiffEditorHunkToolbar: unknown; DiffEditorSelectionToolbar: unknown };
  export const MenuRegistry: {
    appendMenuItem(
      menu: unknown,
      item: {
        command: { id: string; title: string; icon?: { id: string } };
        group?: string;
        order?: number;
        when?: unknown;
      },
    ): { dispose(): void };
  };
}

declare module "monaco-editor/platform/commands/common/commands.js" {
  export const CommandsRegistry: {
    registerCommand<T>(
      id: string,
      handler: (accessor: unknown, context: T) => void,
    ): {
      dispose(): void;
    };
  };
}

declare module "monaco-editor/platform/contextkey/common/contextkey.js" {
  export const ContextKeyExpr: { equals(key: string, value: string): unknown };
}

declare module "monaco-editor/editor/standalone/browser/standaloneServices.js" {
  export const StandaloneServices: {
    initialize(overrides: Record<string, unknown>): unknown;
    get(service: unknown): unknown;
  };
}

declare module "monaco-editor/editor/browser/widget/diffEditor/diffProviderFactoryService.js" {
  export const IDiffProviderFactoryService: unknown;
}

declare module "monaco-editor/editor/common/core/ranges/lineRange.js" {
  export class LineRange {
    constructor(startLineNumber: number, endLineNumberExclusive: number);
    readonly startLineNumber: number;
    readonly endLineNumberExclusive: number;
  }
}

declare module "monaco-editor/editor/common/diff/rangeMapping.js" {
  import type { Range } from "monaco-editor/editor";
  import type { LineRange } from "monaco-editor/editor/common/core/ranges/lineRange.js";
  export class RangeMapping {
    constructor(originalRange: Range, modifiedRange: Range);
  }
  export class DetailedLineRangeMapping {
    constructor(original: LineRange, modified: LineRange, innerChanges: RangeMapping[]);
  }
}
