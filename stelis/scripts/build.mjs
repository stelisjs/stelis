#!/usr/bin/env node
import postcss from "postcss";
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import { build } from "vite";

process.env.NODE_ENV = "production";
const root = resolve(import.meta.dirname, "../..");
const require = createRequire(import.meta.url);
const tscBin = require.resolve("typescript/bin/tsc");
const emitted = new Set();

const generated = join(root, "stelis/src/react/generated");
mkdirSync(generated, { recursive: true });
const tailwindPackage = require.resolve("@tailwindcss/cli/package.json");
const tailwindBin = resolve(
  tailwindPackage,
  "..",
  JSON.parse(readFileSync(tailwindPackage, "utf8")).bin.tailwindcss,
);
const cssBuild = spawnSync(
  process.execPath,
  [tailwindBin, "-i", "stelis/src/react/shadcn.css", "--minify"],
  {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
    maxBuffer: 64 * 1024 * 1024,
  },
);
if (cssBuild.status !== 0) {
  process.exit(cssBuild.status ?? 1);
}
const stylesheet = postcss.parse(cssBuild.stdout);
const localUnits = (value) =>
  value.replace(
    /(-?\d*\.?\d+)rem\b/g,
    (_, amount) => Number(amount) * 16 + "px",
  );
stylesheet.walkDecls((declaration) => {
  declaration.value = localUnits(declaration.value);
});
stylesheet.walkAtRules("media", (rule) => {
  rule.params = localUnits(rule.params);
});
stylesheet.walkRules((rule) => {
  if (rule.selectors.includes(":host")) {
    rule.selectors = [...rule.selectors, "[data-stelis-chat-root]"];
  }
});

const defaults = postcss.rule({ selector: "*,::before,::after" });
stylesheet.walkAtRules("property", (rule) => {
  const declarations = Object.fromEntries(
    rule.nodes.map((node) => [node.prop, node.value]),
  );
  if (declarations.inherits !== "false") {
    throw new Error("Unexpected inherited CSS property: " + rule.params);
  }
  defaults.append({
    prop: rule.params,
    value: declarations["initial-value"] ?? "initial",
  });
  rule.remove();
});
stylesheet.append(
  postcss.atRule({ name: "layer", params: "base" }).append(defaults),
);
const compiledCss = stylesheet.toString();
const terminalCss = readFileSync(
  require.resolve("@xterm/xterm/css/xterm.css"),
  "utf8",
);
writeFileSync(
  join(generated, "chat-styles.ts"),
  `export const chatStyles: string = ${JSON.stringify(compiledCss + "\n" + terminalCss)};
`,
);
writeFileSync(
  join(generated, "stelis-version.ts"),
  `export const stelisVersion: string = ${JSON.stringify(
    JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version,
  )};
`,
);
for (const project of ["stelis", "plugins", "bots"]) {
  for (const file of tsc(["-p", project, "--listEmittedFiles"])) {
    emitted.add(file);
  }
}
const reactProject = ["-p", "stelis/tsconfig.react.json", "--listEmittedFiles"];
for (const file of tsc([...reactProject, "--emitDeclarationOnly"])) {
  emitted.add(file);
}
for (const file of await buildReact()) {
  emitted.add(file);
}
const compatibilityCss = join(root, "stelis/dist/react/chat.css");
writeFileSync(
  compatibilityCss,
  "/* Chat styles are bundled inside its shadow root. */\n",
);
emitted.add(compatibilityCss);

for (const dir of ["squishmoji", "ui", "zustand"]) {
  const license = join(root, `stelis/dist/react/${dir}/LICENSE.md`);
  copyFileSync(join(root, `stelis/src/react/${dir}/LICENSE.md`), license);
  emitted.add(license);
}
const sandboxScripts = join(root, "bots/claude/sandbox");
for (const name of readdirSync(sandboxScripts)) {
  const script = join(root, "stelis/dist/bots/claude/sandbox", name);
  mkdirSync(join(script, ".."), { recursive: true });
  copyFileSync(join(sandboxScripts, name), script);
  emitted.add(script);
}
prune(join(root, "stelis/dist"));

function tsc(args) {
  const run = spawnSync(process.execPath, [tscBin, ...args], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  });
  const files = [];
  for (const line of run.stdout.split("\n")) {
    if (line.startsWith("TSFILE: ")) {
      files.push(resolve(root, line.slice("TSFILE: ".length)));
    } else if (line.length > 0) {
      console.log(line);
    }
  }
  if (run.status !== 0) {
    process.exit(run.status ?? 1);
  }
  return files;
}

async function buildReact() {
  const outDir = join(root, "stelis/dist/react");
  const result = await build({
    configFile: join(root, "vite.config.ts"),
    logLevel: "warn",
  });
  return [result]
    .flat()
    .flatMap(({ output }) => output)
    .flatMap((chunk) => [
      chunk.fileName,
      ...(chunk.sourcemapFileName ? [chunk.sourcemapFileName] : []),
    ])
    .map((file) => join(outDir, file));
}

function prune(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      prune(path);
      if (readdirSync(path).length === 0) {
        rmSync(path, { recursive: true });
      }
    } else if (!emitted.has(path)) {
      rmSync(path);
    }
  }
}
