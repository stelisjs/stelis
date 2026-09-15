// The environment of every process a host spawns: the server's own, with the
// `stelis` CLI on PATH so a hook, script or session can call it however the
// server itself was started, and the run's variables on top.

import { chmodSync, existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { fileURLToPath } from "node:url";

const cliPath = fileURLToPath(new URL("../cli/index.js", import.meta.url));
let binDir: string | undefined | null;

// A directory holding a `stelis` launcher bound to this Node and this CLI,
// created once per server. Null where no launcher can be written.
function stelisBinDir(): string | undefined {
  if (binDir !== undefined) return binDir ?? undefined;
  if (process.platform === "win32" || !existsSync(cliPath)) {
    binDir = null;
    return undefined;
  }
  try {
    const dir = mkdtempSync(join(tmpdir(), "stelis-bin-"));
    const shim = join(dir, "stelis");
    writeFileSync(shim, `#!/bin/sh\nexec '${process.execPath}' '${cliPath}' "$@"\n`);
    chmodSync(shim, 0o755);
    binDir = dir;
  } catch {
    binDir = null;
  }
  return binDir ?? undefined;
}

export function spawnEnv(vars: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  const bin = stelisBinDir();
  if (bin !== undefined)
    env["PATH"] = env["PATH"] === undefined ? bin : `${bin}${delimiter}${env["PATH"]}`;
  for (const [key, value] of Object.entries(vars)) if (value !== undefined) env[key] = value;
  return env;
}
