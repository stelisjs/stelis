import "monaco-editor/features/codicon/register";
import "monaco-editor/features/clipboard/register";
import "monaco-editor/features/diffEditor/register";
import "monaco-editor/features/find/register";
import "monaco-editor/basic-languages/monaco.contribution";
import { editor, languages } from "monaco-editor/editor";
import type { ResolvedTheme } from "../shared/theme.ts";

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

export { editor };
