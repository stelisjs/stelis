// Loading a feeder from a path, the way `orchid feeder` gets one: a module whose
// feeder export is unambiguous.

import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { isFeederDef, type FeederDef } from "./feeder.js";

export class FeederLoadError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "FeederLoadError";
  }
}

/**
 * Imports `path` and returns the feeder it exports: the default export, or a
 * single named one. Two different named feeders and no default is ambiguous —
 * a file is one feeder here, and guessing which would be a coin flip.
 */
export async function loadFeeder(path: string): Promise<FeederDef> {
  const file = resolve(path);
  if (!existsSync(file)) {
    throw new FeederLoadError(`No feeder file at "${file}".`);
  }

  let module: Record<string, unknown>;
  try {
    module = (await import(pathToFileURL(file).href)) as Record<string, unknown>;
  } catch (cause) {
    throw new FeederLoadError(loadErrorMessage(file, cause), { cause });
  }

  if (isFeederDef(module.default)) return module.default;

  const named = Object.entries(module).filter(
    (entry): entry is [string, FeederDef] => isFeederDef(entry[1]),
  );
  // The same feeder exported twice is one feeder, not a choice.
  const distinct = new Set(named.map(([, def]) => def));
  if (distinct.size === 1) return named[0]![1];

  if (distinct.size === 0) {
    throw new FeederLoadError(
      `No feeder found in "${file}". Export the \`defineFeeder({ ... })\` result, ` +
        `as the default export or as a single named one.`,
    );
  }
  throw new FeederLoadError(
    `"${file}" exports more than one feeder (${named.map(([name]) => name).join(", ")}). ` +
      `Run one file per feeder, or mark the one to run as the default export.`,
  );
}

// A `.ts` feeder is loaded by Node's own type stripping, exactly as a config is,
// so it fails the same way on a Node too old for it or on syntax Node cannot strip.
function loadErrorMessage(file: string, cause: unknown): string {
  const code = (cause as { code?: string } | undefined)?.code;
  if (
    file.endsWith(".ts") &&
    (code === "ERR_UNKNOWN_FILE_EXTENSION" || cause instanceof SyntaxError)
  ) {
    return (
      `Failed to load the feeder at "${file}". Orchid runs a TypeScript feeder directly via ` +
      `Node's native type stripping, which requires Node >= 24 and erasable syntax only ` +
      `(no enums, namespaces, or parameter properties).`
    );
  }
  return `The feeder at "${file}" threw while loading: ${
    cause instanceof Error ? cause.message : String(cause)
  }`;
}
