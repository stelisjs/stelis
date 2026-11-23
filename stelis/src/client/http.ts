import type { Envelope } from "../core/eventsourcing/definitions/event.js";
import type { CommandOutcome } from "../core/eventsourcing/definitions/command.js";

export class StelisError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: unknown;

  constructor(
    status: number,
    code: string,
    message: string,
    details?: unknown,
  ) {
    super(message);
    this.name = "StelisError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface JsonRequestOptions {
  method?: string;
  body?: string | FormData;
  token?: string;
}

export async function requestJson<T>(
  baseUrl: string,
  path: string,
  options: JsonRequestOptions = {},
): Promise<T> {
  const { method = "GET", body, token } = options;
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    credentials: "include",
    headers: {
      ...(typeof body === "string"
        ? { "content-type": "application/json" }
        : {}),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body,
  });
  const parsed: unknown = await response.json().catch(() => undefined);
  if (!response.ok) {
    const { code, message, details } =
      (
        parsed as
          | { error?: { code?: string; message?: string; details?: unknown } }
          | undefined
      )?.error ?? {};
    throw new StelisError(
      response.status,
      code ?? "unknown",
      message ?? `Request to ${path} failed with status ${response.status}.`,
      details,
    );
  }
  return parsed as T;
}

export function reviveEnvelope<Payload>(
  event: Envelope<Payload>,
): Envelope<Payload> {
  event.timestamp = new Date(event.timestamp);
  return event;
}

export function reviveOutcome(outcome: CommandOutcome): CommandOutcome {
  reviveEnvelope(outcome.command);
  for (const envelope of outcome.caused) {
    reviveEnvelope(envelope);
  }
  return outcome;
}

export function trimTrailingSlash(url: string): string {
  return url.replace(/\/+$/, "");
}
