import { CliError } from "./shared.js";

export interface ParsedFlags {
  positionals: string[];
  flags: Map<string, string>;
}

const LONG_FLAG = /^--([^=]+)(?:=([\s\S]*))?$/;

export function parseFlags(tokens: readonly string[]): ParsedFlags {
  const positionals: string[] = [];
  const flags = new Map<string, string>();

  for (let index = 0; index < tokens.length; index++) {
    const token = tokens[index];
    const match = LONG_FLAG.exec(token);
    if (match === null) {
      if (token.startsWith("-")) {
        throw new CliError(
          `Unknown flag "${token}". Fields and question keys are long flags: --<name> <value>.`,
        );
      }
      positionals.push(token);
      continue;
    }

    const [, name, inlineValue] = match;
    const next = tokens[index + 1];
    const nextIsValue = next !== undefined && !next.startsWith("--");
    const value = inlineValue ?? (nextIsValue ? tokens[++index] : undefined);
    if (value === undefined) {
      throw new CliError(
        `Flag "--${name}" needs a value: --${name} <value>, ` +
          `or --${name}=<value> for a value that starts with "--".`,
      );
    }
    if (flags.has(name)) {
      throw new CliError(`Flag "--${name}" is given more than once.`);
    }
    flags.set(name, value);
  }

  return { positionals, flags };
}
