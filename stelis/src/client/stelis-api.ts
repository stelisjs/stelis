import type { z } from "zod";
import { DEFAULT_PORT } from "../core/config/services/config.js";
import type {
  Envelope,
  EventDef,
} from "../core/eventsourcing/definitions/event.js";
import {
  StelisError,
  requestJson,
  reviveEnvelope,
  trimTrailingSlash,
  type JsonRequestOptions,
} from "./http.js";

export type EventSelector = EventDef | string;

type SelectedPayload<Selector> =
  Selector extends EventDef<string, infer Schema extends z.ZodType>
    ? z.infer<Schema>
    : unknown;

export interface ReadLastEventOptions {
  url?: string;
}

/**
 * Reads the event with the greatest log position for one type, or `undefined`
 * when none exists. Fetches one event without loading its history. Commands
 * are excluded. Passing an event definition types the returned payload.
 *
 * ```ts
 * const tick = await readLastEvent(Tick);
 * const n = (tick?.payload.n ?? 0) + 1;
 * ```
 */
export async function readLastEvent<const Selector extends EventSelector>(
  type: Selector,
  options: ReadLastEventOptions = {},
): Promise<Envelope<SelectedPayload<Selector>> | undefined> {
  const query = new URLSearchParams({
    type: typeof type === "string" ? type : type.name,
  });
  const { event } = await request<{
    event: Envelope<SelectedPayload<Selector>> | null;
  }>(serverUrl(options.url), `/api/events/last?${query.toString()}`);
  return event === null ? undefined : reviveEnvelope(event);
}

function serverUrl(override: string | undefined): string {
  const url = override ?? process.env.STELIS_URL;
  return url ? trimTrailingSlash(url) : `http://localhost:${DEFAULT_PORT}`;
}

async function request<T>(
  url: string,
  path: string,
  options?: JsonRequestOptions,
): Promise<T> {
  try {
    return await requestJson<T>(url, path, {
      token: process.env.STELIS_TOKEN,
      ...options,
    });
  } catch (err) {
    if (err instanceof StelisError) {
      throw err;
    }
    throw new Error(
      `Cannot reach the Stelis server at ${url}. Is \`stelis start\` running? ` +
        `Point elsewhere with STELIS_URL.`,
      { cause: err },
    );
  }
}
