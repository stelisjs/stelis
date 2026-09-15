// The `--<name> <value>` flags whose names are data rather than schema: a task's
// input fields, an ask's question keys. Commander cannot declare them, so the
// tokens it could not classify are parsed here.

import { CliError } from "./shared.js";

export interface ParsedFlags {
  positionals: string[];
  // Flag name → value, in the order given.
  flags: Map<string, string>;
}

const LONG_FLAG = /^--([^=]+)(?:=([\s\S]*))?$/;

// Parses what is left of a command line once commander has taken the flags the
// command declares, which it does wherever on the line they appear.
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
    // `--name value`, unless the next token is a flag of its own, since swallowing it
    // would answer the wrong question or filter on the wrong field.
    const next = tokens[index + 1];
    const value =
      inlineValue ?? (next !== undefined && !next.startsWith("--") ? tokens[++index] : undefined);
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
