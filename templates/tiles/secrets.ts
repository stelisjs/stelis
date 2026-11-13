import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import type { Secret } from "stelisjs";

const file = fileURLToPath(new URL("./.stelis/secrets.json", import.meta.url));

async function readAll(): Promise<Record<string, string[]>> {
  try {
    return JSON.parse(await readFile(file, "utf8"));
  } catch {
    return {};
  }
}

async function readSecret(name: string, version?: number): Promise<string> {
  const versions = (await readAll())[name] ?? [];
  const value = versions[(version ?? versions.length) - 1];
  if (value === undefined) {
    throw new Error(`Secret "${name}" has no saved value.`);
  }
  return value;
}

async function writeSecret(name: string, value: string): Promise<number> {
  const all = await readAll();
  const existing = (all[name] ?? []).indexOf(value);
  if (existing !== -1) {
    return existing + 1;
  }
  const versions = [...(all[name] ?? []), value];
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify({ ...all, [name]: versions }, null, 2), { mode: 0o600 });
  return versions.length;
}

export const fileSecret = (name: string): Secret => ({
  get: ({ version }) => readSecret(name, version),
  set: async (value) => ({ version: await writeSecret(name, value) }),
});
