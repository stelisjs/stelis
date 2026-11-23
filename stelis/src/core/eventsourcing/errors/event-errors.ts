import type { Gap, UnreadableVersion } from "../services/upcast.js";

export type AppendRefusal =
  | "reserved_command_type"
  | "unknown_command_type"
  | "invalid_payload"
  | "reserved_origin";

export class AppendRefused extends Error {
  readonly code: AppendRefusal;
  readonly details?: unknown;

  constructor(code: AppendRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "AppendRefused";
    this.code = code;
    this.details = details;
  }
}

export type QueryRefusal = "unknown_query_type" | "invalid_payload";

export class QueryRefused extends Error {
  readonly code: QueryRefusal;
  readonly details?: unknown;

  constructor(code: QueryRefusal, message: string, details?: unknown) {
    super(message);
    this.name = "QueryRefused";
    this.code = code;
    this.details = details;
  }
}

export class QueryRejected extends Error {
  readonly query: string;

  constructor(query: string, why: string) {
    super(why);
    this.name = "QueryRejected";
    this.query = query;
  }
}

export class AppendsPaused extends Error {
  constructor(why: string) {
    super(why);
    this.name = "AppendsPaused";
  }
}

export class ImportRefused extends Error {
  constructor(why: string) {
    super(why);
    this.name = "ImportRefused";
  }
}

export class ConcurrencyError extends Error {
  readonly streamId: string;
  readonly expectedVersion: number;
  readonly actualVersion: number;

  constructor(
    streamId: string,
    expectedVersion: number,
    actualVersion: number,
  ) {
    super(
      `Concurrency conflict on stream "${streamId}": expected version ${expectedVersion}, but it is at ${actualVersion}.`,
    );
    this.name = "ConcurrencyError";
    this.streamId = streamId;
    this.expectedVersion = expectedVersion;
    this.actualVersion = actualVersion;
  }
}

export class AppendConflictError extends Error {
  readonly streamId: string;
  readonly attempts: number;

  constructor(
    streamId: string,
    attempts: number,
    options?: { cause?: unknown },
  ) {
    super(
      `Append to stream "${streamId}" gave up after ${attempts} attempts due to sustained contention.`,
      options,
    );
    this.name = "AppendConflictError";
    this.streamId = streamId;
    this.attempts = attempts;
  }
}

export class UpcastError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "UpcastError";
  }
}

export function describeGap(gap: Gap): string {
  return gap.newer
    ? `newer than v${gap.current}, the version this build defines`
    : `no upcaster from v${gap.missing} to v${gap.missing + 1}`;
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
          ? [
              "Add the upcasters, or run `stelis migrate` with a build that still has them.",
            ]
          : []),
        ...(newer ? ["Run a build that defines the newer versions."] : []),
      ].join("\n"),
    );
    this.name = "UnreadableLog";
    this.versions = versions;
  }
}
