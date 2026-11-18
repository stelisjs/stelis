import type { EventDef, EventRegistry } from "./event.js";
import type { SchemaVersionCount } from "./ports.js";
import { reason } from "../../shared/reason.js";

export const FIRST_SCHEMA_VERSION = 1;

export function storedVersion(schemaVersion: number | null | undefined): number {
  return schemaVersion ?? FIRST_SCHEMA_VERSION;
}

export type Gap = { newer: true; current: number } | { newer: false; missing: number };

export function gap(def: EventDef, from: number): Gap | undefined {
  if (from > def.version) {
    return { newer: true, current: def.version };
  }
  for (let version = from; version < def.version; version++) {
    if (def.upcast[version] === undefined) {
      return { newer: false, missing: version };
    }
  }
  return undefined;
}

function describeGap(gap: Gap): string {
  return gap.newer
    ? `newer than v${gap.current}, the version this build defines`
    : `no upcaster from v${gap.missing} to v${gap.missing + 1}`;
}

export class UpcastError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UpcastError";
  }
}

export function upcast(def: EventDef, payload: unknown, from: number): unknown {
  if (from === def.version) {
    return payload;
  }
  const unread = gap(def, from);
  if (unread !== undefined) {
    throw new UpcastError(`"${def.name}" v${from}: ${describeGap(unread)}.`);
  }
  let current = payload;
  for (let version = from; version < def.version; version++) {
    try {
      current = def.upcast[version]!(current);
    } catch (err) {
      throw new UpcastError(
        `"${def.name}" upcaster from v${version} to v${version + 1} threw: ${reason(err)}`,
        { cause: err },
      );
    }
  }
  const parsed = def.schema.safeParse(current);
  if (!parsed.success) {
    throw new UpcastError(
      `"${def.name}" v${from} upcast to v${def.version} fails its schema: ${reason(parsed.error)}`,
      { cause: parsed.error },
    );
  }
  return parsed.data;
}

export interface UnreadableVersion extends SchemaVersionCount {
  gap: Gap;
}

export function unreadableVersions(
  counts: readonly SchemaVersionCount[],
  registry: EventRegistry,
): UnreadableVersion[] {
  return counts.flatMap((count) => {
    const def = registry.get(count.type);
    const unread = def === undefined ? undefined : gap(def, count.schemaVersion);
    return unread === undefined ? [] : [{ ...count, gap: unread }];
  });
}

export class UnreadableLog extends Error {
  readonly versions: readonly UnreadableVersion[];

  constructor(versions: readonly UnreadableVersion[]) {
    const lines = versions.map(
      ({ type, schemaVersion, count, gap }) =>
        `  ${type} v${schemaVersion} (${count} ${count === 1 ? "event" : "events"}): ${describeGap(gap)}`,
    );
    const missing = versions.some(({ gap }) => !gap.newer);
    const newer = versions.some(({ gap }) => gap.newer);
    super(
      [
        "The event log has events this build cannot read:",
        ...lines,
        ...(missing
          ? ["Add the upcasters, or run `stelis migrate` with a build that still has them."]
          : []),
        ...(newer ? ["Run a build that defines the newer versions."] : []),
      ].join("\n"),
    );
    this.name = "UnreadableLog";
    this.versions = versions;
  }
}
