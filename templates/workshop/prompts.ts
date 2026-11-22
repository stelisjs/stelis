import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fillPrompt } from "stelisjs";

const PROMPTS = join(import.meta.dirname, "prompts");

export const promptFile = (name: string) => join(PROMPTS, `${name}.md`);

export function readPrompt(
  name: string,
  values: Record<string, string>,
): string {
  const file = promptFile(name);
  if (!existsSync(file)) {
    throw new Error(`There is no prompt ${file}.`);
  }
  return fillPrompt(readFileSync(file, "utf8").trimEnd(), values, file);
}
