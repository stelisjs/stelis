import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const PROMPTS = fileURLToPath(new URL("./prompts/", import.meta.url));

export const promptFile = (name: string) => join(PROMPTS, `${name}.md`);

export const fill = (text: string, values: Record<string, string>, source: string): string =>
  text.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
    const value = values[key];
    if (value === undefined) {
      throw new Error(`${source} uses {{${key}}}, which is not set here.`);
    }
    return value;
  });

export function readPrompt(name: string, values: Record<string, string>): string {
  const file = promptFile(name);
  if (!existsSync(file)) {
    throw new Error(`There is no prompt ${file}.`);
  }
  return fill(readFileSync(file, "utf8").trimEnd(), values, file);
}
