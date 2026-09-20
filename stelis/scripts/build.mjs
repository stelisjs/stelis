#!/usr/bin/env node
// Prunes after emitting instead of clearing `dist` first: the integration suite
// spawns the CLI from `dist` while a pack may be rebuilding it.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../..");
const tscBin = createRequire(import.meta.url).resolve("typescript/bin/tsc");
const emitted = new Set();

for (const project of ["stelis", "stelis/tsconfig.react.json", "plugins"]) {
  for (const file of tsc(["-p", project, "--listEmittedFiles"])) emitted.add(file);
}
tsc(["-p", "stelis/tsconfig.dashboard.json"]);
const chatCss = join(root, "stelis/dist/react/chat.css");
copyFileSync(join(root, "stelis/src/react/chat.css"), chatCss);
emitted.add(chatCss);
const avatarSource = join(root, "stelis/src/react/avatars");
const avatarOutput = join(root, "stelis/dist/react/avatars");
mkdirSync(avatarOutput, { recursive: true });
for (const file of readdirSync(avatarSource)) {
  if (!file.endsWith(".svg")) continue;
  const destination = join(avatarOutput, file);
  copyFileSync(join(avatarSource, file), destination);
  emitted.add(destination);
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
    if (line.startsWith("TSFILE: ")) files.push(resolve(root, line.slice("TSFILE: ".length)));
    else if (line.length > 0) console.log(line);
  }
  if (run.status !== 0) process.exit(run.status ?? 1);
  return files;
}

function prune(directory) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) {
      prune(path);
      if (readdirSync(path).length === 0) rmSync(path, { recursive: true });
    } else if (!emitted.has(path)) {
      rmSync(path);
    }
  }
}
