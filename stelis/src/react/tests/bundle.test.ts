import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test } from "vite-plus/test";

const dist = resolve(dirname(fileURLToPath(import.meta.url)), "../../../dist");

const ALLOWED_PACKAGES = new Set([
  "@base-ui/react/dialog",
  "@base-ui/react/checkbox",
  "@base-ui/react/collapsible",
  "@base-ui/react/combobox",
  "@base-ui/react/menu",
  "@base-ui/react/popover",
  "@base-ui/react/select",
  "@base-ui/react/tabs",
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
  "@xterm/addon-unicode11",
  "@xterm/addon-webgl",
]);

const SPECIFIER =
  /(?:(?<=[\s}*])from\s*|\bimport\s*\(\s*|(?:^|[\s;}])import\s*)["']([^"']+)["']/gm;

async function importGraph(
  entry: string,
): Promise<{ files: string[]; packages: Set<string> }> {
  const files: string[] = [];
  const packages = new Set<string>();
  const queue = [entry];

  while (queue.length > 0) {
    const file = queue.pop()!;
    if (files.includes(file)) {
      continue;
    }
    files.push(file);
    const source = await readFile(file, "utf8");
    for (const [, specifier] of source.matchAll(SPECIFIER)) {
      if (specifier!.startsWith(".")) {
        queue.push(resolve(dirname(file), specifier!));
      } else {
        packages.add(specifier!);
      }
    }
  }
  return { files, packages };
}

test("the react entrypoint pulls in no server-only module", async () => {
  const { files, packages } = await importGraph(`${dist}/react/index.js`);

  expect(files.length).toBeGreaterThan(1);
  expect([...packages].filter((name) => !ALLOWED_PACKAGES.has(name))).toEqual(
    [],
  );
  for (const name of packages) {
    expect(name.startsWith("node:")).toBe(false);
  }
  for (const file of files) {
    const source = await readFile(file, "utf8");
    expect(source).not.toMatch(/require\(|["']node:/);
  }
});
