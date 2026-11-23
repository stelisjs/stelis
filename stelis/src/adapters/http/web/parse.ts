import { z } from "zod";
import {
  EVENT_KINDS,
  type EventKind,
} from "../../../core/eventsourcing/definitions/event.js";
import { HttpError } from "./errors.js";

export const DEFAULT_WAIT_TIMEOUT_MS = 25_000;

export const DEFAULT_ORIGIN = "http";

export const externalEntryBody = z.object({
  type: z.string(),
  payload: z.unknown(),
  origin: z.string().optional(),
  runId: z.string().optional(),
  correlationId: z.string().optional(),
});

export const EXTERNAL_ENTRY_SHAPE =
  "{ type, payload, origin?, runId?, correlationId? }";

export function parseBody<T extends z.ZodType>(
  schema: T,
  body: unknown,
  shape: string,
): z.infer<T> {
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new HttpError(
      400,
      "invalid_body",
      `Request body must be ${shape}.`,
      parsed.error.issues,
    );
  }
  return parsed.data as z.infer<T>;
}

export function parseQuery<T extends z.ZodType>(
  schema: T,
  query: unknown,
): z.infer<T> {
  const parsed = schema.safeParse(query);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "query");
    throw new HttpError(
      400,
      `invalid_${field}`,
      `Query parameter \`${field}\` is invalid.`,
      parsed.error.issues,
    );
  }
  return parsed.data as z.infer<T>;
}

export function optionalEnum<T extends z.ZodEnum>(
  schema: T,
  raw: unknown,
  name: string,
): z.infer<T> | undefined {
  const value = single(raw);
  if (value === undefined) {
    return undefined;
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new HttpError(
      400,
      `invalid_${name}`,
      `Query parameter \`${name}\` takes ${schema.options.map((option) => `"${String(option)}"`).join(" or ")}, not "${value}".`,
    );
  }
  return parsed.data as z.infer<T>;
}

export function kindsOf(raw: unknown): EventKind[] | undefined {
  const values = many(raw);
  if (values.length === 0) {
    return undefined;
  }
  for (const value of values) {
    if (!EVENT_KINDS.includes(value as EventKind)) {
      throw new HttpError(
        400,
        "invalid_kinds",
        `Query parameter \`kinds\` takes "event" or "command", not "${value}".`,
      );
    }
  }
  return values as EventKind[];
}

export function single(value: unknown): string | undefined {
  if (Array.isArray(value)) {
    return single(value.at(-1));
  }
  return typeof value === "string" ? value : undefined;
}

export function many(value: unknown): string[] {
  const values = Array.isArray(value) ? value : [value];
  return values
    .filter((entry): entry is string => typeof entry === "string")
    .flatMap((entry) => entry.split(","))
    .filter((entry) => entry !== "");
}

export function awaitFlag(value: unknown): boolean {
  const flag = single(value);
  if (flag === undefined) {
    return false;
  }
  if (flag === "1" || flag === "true") {
    return true;
  }
  throw new HttpError(
    400,
    "invalid_await",
    "Query parameter `await` is `1` or `true`.",
  );
}

export function waitTimeout(value: unknown): number {
  if (value === undefined) {
    return DEFAULT_WAIT_TIMEOUT_MS;
  }
  const parsed = position(single(value));
  if (parsed === undefined) {
    throw new HttpError(
      400,
      "invalid_timeout",
      "Query parameter `timeoutMs` must be a non-negative integer.",
    );
  }
  return Math.min(parsed, DEFAULT_WAIT_TIMEOUT_MS);
}

export function fromQuery(value: unknown): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  const parsed = position(value);
  if (parsed === undefined) {
    throw new HttpError(
      400,
      "invalid_from",
      "Query parameter `from` must be a log position.",
    );
  }
  return parsed;
}

function position(value: unknown): number | undefined {
  if (typeof value !== "string" || value === "") {
    return undefined;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}
