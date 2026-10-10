import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vitest";

// `stelisjs/react` is bundled into a browser. Walking the emitted import
// graph is a stricter check than bundling it would be: a `pg` or `node:fs`
// import anywhere in the graph fails here even if a bundler would tree-shake it.

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../../dist");

// Bare specifiers the browser entrypoint is allowed to pull in. `zod` comes with
// the event definitions a UI folds and emits against; the xterm three are the
// terminal component's, and are reached only through its lazy imports.
const ALLOWED_PACKAGES = new Set([
  "@base-ui/react/dialog",
  "@base-ui/react/checkbox",
  "@base-ui/react/combobox",
  "@base-ui/react/menu",
  "@base-ui/react/popover",
  "@base-ui/react/select",
  "@base-ui/react/tooltip",
  "lucide-react",
  "@iconify/react",
  "@iconify-icons/ic/baseline-filter-vintage",
  "clsx",
  "tailwind-merge",
  "class-variance-authority",
  "react",
  "react-dom",
  "react/jsx-runtime",
  "react/compiler-runtime",
  "zod",
  "@xterm/xterm",
  "@xterm/xterm/css/xterm.css",
  "@xterm/addon-fit",
]);

// Every specifier the emitted code can name: a `from` clause, a bare
// side-effect import, and a dynamic one. Missing a form would mean walking less
// of the graph than the test claims to.
const SPECIFIER = /(?:(?<=[\s}*])from\s*|\bimport\s*\(\s*|(?:^|[\s;}])import\s*)["']([^"']+)["']/gm;

async function importGraph(entry: string): Promise<{ files: string[]; packages: Set<string> }> {
  const files: string[] = [];
  const packages = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.includes(file)) continue;
    files.push(file);
    const source = await readFile(file, "utf8");
    for (const [, specifier] of source.matchAll(SPECIFIER)) {
      if (specifier!.startsWith(".")) queue.push(resolve(dirname(file), specifier!));
      else packages.add(specifier!);
    }
  }
  return { files, packages };
}

test("the react entrypoint pulls in no server-only module", async () => {
  const { files, packages } = await importGraph(`${dist}/react/index.js`);

  expect(files.length).toBeGreaterThan(1);
  expect([...packages].filter((name) => !ALLOWED_PACKAGES.has(name))).toEqual([]);
  for (const name of packages) expect(name.startsWith("node:")).toBe(false);
  // Nothing in the graph should be reaching for a Node built-in by any spelling.
  for (const file of files) {
    const source = await readFile(file, "utf8");
    expect(source).not.toMatch(/require\(|["']node:/);
  }
});
