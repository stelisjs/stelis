// The wire every client outside the server shares: the error envelope a
// rejection carries, and the JSON request that turns one into a throw.
//
// Bundled into the browser through `stelisjs/react`, so nothing here may
// depend on Node.

import type { Envelope } from "../event-store/event.js";
import type { CommandOutcome } from "../event-store/command.js";

// What the server sends when a request is rejected. `details` carries the zod
// issues behind an invalid payload or completion, which is why a form has
// something to show the user.
export class StelisError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = "StelisError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface JsonRequestOptions {
  method?: string;
  // Already encoded, so a body that cannot be serialised fails in the caller,
  // where the bug is, rather than in here among the transport failures.
  body?: string;
}

/**
 * One JSON request against the server, rejecting with an `StelisError` for
 * anything non-2xx. A connection that never got an answer rejects with fetch's
 * own error, which a caller with better wording for it can catch.
 */
export async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: JsonRequestOptions = {},
): Promise<T> {
  const { method = "GET", body } = options;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers: body === undefined ? undefined : { "content-type": "application/json" },
    body,
  });
  const parsed: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const { code, message, details } =
      (parsed as { error?: { code?: string; message?: string; details?: unknown } } | undefined)
        ?.error ?? {};
    throw new StelisError(
      response.status,
      code ?? "unknown",
      message ?? `Request to ${path} failed with status ${response.status}.`,
      details,
    );
  }
  return parsed as T;
}

// `timestamp` crosses as an ISO string; the envelope type says Date, and a
// reducer comparing timestamps would otherwise be comparing strings.
export function reviveEnvelope<Payload>(event: Envelope<Payload>): Envelope<Payload> {
  event.timestamp = new Date(event.timestamp);
  return event;
}

export function reviveOutcome(outcome: CommandOutcome): CommandOutcome {
  reviveEnvelope(outcome.command);
  for (const envelope of outcome.caused) reviveEnvelope(envelope);
  return outcome;
}

// So a base url and a path never join into `//api`.
export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}

// What a caught value says when it reaches a log line or an error field.
export function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
