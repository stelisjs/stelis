import type { Envelope, EventKind } from "../definitions/event.js";
import type { EventLog } from "./event-log.js";

export interface EventQuery {
  from?: number;
  limit?: number;
  types?: readonly string[];
  kinds?: EventKind[];
  correlationId?: string;
  causationId?: string;
  streamId?: string;
  origin?: string;
  payload?: Readonly<Record<string, string>>;
  reads?: (entry: Envelope) => boolean;
}

export async function queryEvents(
  log: EventLog,
  query: EventQuery = {},
): Promise<Envelope[]> {
  const matches = (event: Envelope) =>
    (query.causationId === undefined ||
      event.causationId === query.causationId) &&
    (query.streamId === undefined || event.streamId === query.streamId) &&
    (query.origin === undefined || event.origin === query.origin) &&
    matchesPayload(event.payload, query.payload ?? {}) &&
    (query.reads === undefined || query.reads(event));

  const collected: Envelope[] = [];
  for await (const event of log.read({
    fromPosition: query.from ?? 0,
    types:
      query.types !== undefined && query.types.length > 0
        ? [...query.types]
        : undefined,
    kinds: query.kinds,
    correlationId: query.correlationId,
  })) {
    if (!matches(event)) {
      continue;
    }
    collected.push(event);
    if (query.limit !== undefined && collected.length > query.limit) {
      collected.shift();
    }
  }
  return collected;
}

function matchesPayload(
  payload: unknown,
  filters: Readonly<Record<string, string>>,
): boolean {
  const fields = Object.entries(filters);
  if (fields.length === 0) {
    return true;
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    return false;
  }
  const record = payload as Record<string, unknown>;
  return fields.every(([field, value]) => record[field] === value);
}
