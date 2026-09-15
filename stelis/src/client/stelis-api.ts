// What a script outside the server needs of it: append events, read the ones
// already there. No url, no JSON, no envelope shape: a cron script or a hook
// defines the event and Stelis's own definitions type it.

import { basename } from "node:path";
import type { z } from "zod";
import { DEFAULT_PORT, loadConfig } from "../config/config.js";
import type { Envelope, EventDef, EventKind, PendingEvent } from "../event-store/event.js";
import type { CommandOutcome, PendingCommand } from "../event-store/command.js";
import {
  StelisError,
  requestJson,
  reviveEnvelope,
  reviveOutcome,
  trimTrailingSlash,
  type JsonRequestOptions,
} from "./http.js";

/**
 * Where a script sends its requests: `STELIS_URL` first, which is injected into
 * every cron script and workflow step, then the port the project's own config serves on,
 * then the default. The same order `stelis` itself resolves in, minus the flag.
 */
export async function resolveStelisUrl(cwd = process.cwd()): Promise<string> {
  if (process.env.STELIS_URL) return trimTrailingSlash(process.env.STELIS_URL);
  let port = DEFAULT_PORT;
  try {
    port = (await loadConfig(cwd)).config.port;
  } catch {
    // No config here, or one that does not load: the script is being run
    // outside a project, which the default covers.
  }
  return `http://localhost:${port}`;
}

// The origin an emit carries when the script names none: the file it came from,
// the way a UI's is the app it came from.
function scriptOrigin(): string {
  const entry = process.argv[1];
  return entry === undefined || entry === "" ? "script" : `script:${basename(entry)}`;
}

// A run, as `STELIS_TASK_ID` and `STELIS_CORRELATION_ID` in a spawned script's
// environment name it.
export interface RunLineage {
  taskId?: string;
  correlationId?: string;
}

export interface EmitOptions {
  // Names this script in the `origin` of what it emits. Defaults to
  // `script:<filename>`.
  origin?: string;
  // The server to talk to, in place of the resolved one.
  url?: string;
  // The run these events belong to. Defaults to the one in the environment.
  // `null` appends them as a story of their own.
  run?: RunLineage | null;
}

function fromEnv(value: string | undefined): string | undefined {
  return value === undefined || value === "" ? undefined : value;
}

function runLineage(run: RunLineage | null | undefined): RunLineage {
  if (run === null) return {};
  if (run !== undefined) return run;
  return {
    taskId: fromEnv(process.env.STELIS_TASK_ID),
    correlationId: fromEnv(process.env.STELIS_CORRELATION_ID),
  };
}

/**
 * Appends one event. The type must be in the project's registry and the payload
 * must validate, so the safe way to build the argument is the event definition's
 * own `create`:
 *
 * ```ts
 * await emit(Tick.create({ n }));
 * ```
 *
 * The event belongs to the run named in the environment; `{ run: null }` opts out.
 *
 * Rejects with an `StelisError` whose `details` are the zod issues when the
 * server refuses it.
 */
export async function emit<Payload>(
  event: PendingEvent<Payload>,
  options: EmitOptions = {},
): Promise<Envelope<Payload>> {
  // Encoded before the request, so a payload that cannot be serialised is
  // reported as the caller's bug rather than as a server that is not up.
  const body = JSON.stringify({
    type: event.type,
    payload: event.payload,
    origin: options.origin ?? scriptOrigin(),
    ...runLineage(options.run),
  });
  const envelope = await request<Envelope<Payload>>(await serverUrl(options.url), "/api/events", {
    method: "POST",
    body,
  });
  return reviveEnvelope(envelope);
}

export interface SendOptions extends EmitOptions {
  // Resolve with the handler's outcome, once it has returned or refused,
  // instead of with the command as appended.
  await?: boolean;
}

/**
 * Sends a command: one request for exactly one handler to act, recorded in the
 * log beside the events it causes. Same lineage and rejection rules as `emit`.
 *
 * ```ts
 * const outcome = await send(HideRecipe.create({ recipeId }), { await: true });
 * if (outcome.status === "rejected") show(outcome.reason);
 * ```
 */
export function send<Payload>(
  command: PendingCommand<Payload>,
  options?: EmitOptions & { await?: false },
): Promise<Envelope<Payload>>;
export function send<Payload>(
  command: PendingCommand<Payload>,
  options: EmitOptions & { await: true },
): Promise<CommandOutcome>;
export function send<Payload>(
  command: PendingCommand<Payload>,
  options?: SendOptions,
): Promise<Envelope<Payload> | CommandOutcome>;
export async function send<Payload>(
  command: PendingCommand<Payload>,
  options: SendOptions = {},
): Promise<Envelope<Payload> | CommandOutcome> {
  const body = JSON.stringify({
    type: command.type,
    payload: command.payload,
    origin: options.origin ?? scriptOrigin(),
    ...runLineage(options.run),
  });
  const url = await serverUrl(options.url);
  if (options.await) {
    const outcome = await request<CommandOutcome>(url, "/api/commands?await=1", {
      method: "POST",
      body,
    });
    return reviveOutcome(outcome);
  }
  const envelope = await request<Envelope<Payload>>(url, "/api/commands", {
    method: "POST",
    body,
  });
  return reviveEnvelope(envelope);
}

type Envelopes<Events extends readonly PendingEvent<unknown>[]> = {
  [Index in keyof Events]: Events[Index] extends PendingEvent<infer Payload>
    ? Envelope<Payload>
    : never;
};

/**
 * Appends several events as one fact, one atomic append, so a reader of the log
 * never sees some of them:
 *
 * ```ts
 * await emitAll([
 *   IssueCreated.create(snapshot),
 *   CommentsAdded.create({ key, comments }),
 * ]);
 * ```
 *
 * Resolves with an envelope per event in argument order, each typed by that
 * event's payload. The whole batch carries one `origin` and belongs to one run,
 * and one event the server refuses appends none of them.
 */
export async function emitAll<const Events extends readonly PendingEvent<unknown>[]>(
  events: Events,
  options: EmitOptions = {},
): Promise<Envelopes<Events>> {
  if (events.length === 0) return [] as unknown as Envelopes<Events>;
  const origin = options.origin ?? scriptOrigin();
  const run = runLineage(options.run);
  const body = JSON.stringify(
    events.map((event) => ({ type: event.type, payload: event.payload, origin, ...run })),
  );
  const envelopes = await request<Envelope[]>(await serverUrl(options.url), "/api/events", {
    method: "POST",
    body,
  });
  return envelopes.map((envelope) => reviveEnvelope(envelope)) as Envelopes<Events>;
}

// An event to read, named either by its definition, which types the payloads
// that come back, or by its type alone.
export type EventSelector = EventDef | string;

type SelectedPayload<Selector> =
  Selector extends EventDef<string, infer Schema extends z.ZodType> ? z.infer<Schema> : unknown;

export interface ReadEventsOptions {
  // Reads what came after this log position, exclusive, so the default 0 is the
  // whole history and a resumed read passes the position it stopped at.
  from?: number;
  // Which kinds of envelope to read. Defaults to events only.
  kinds?: EventKind[];
  url?: string;
}

/**
 * Reads history as an array: the log up to the moment of the call, filtered to
 * `types`. Use `readLastEvent` when only the most recent event is needed.
 *
 * Passing definitions rather than names is what types `payload`; passing none
 * reads every type.
 */
export async function readEvents<const Selector extends EventSelector>(
  types?: Selector | readonly Selector[],
  options: ReadEventsOptions = {},
): Promise<Envelope<SelectedPayload<Selector>>[]> {
  const query = new URLSearchParams();
  if (options.from !== undefined) query.set("from", String(options.from));
  for (const kind of options.kinds ?? []) query.append("kinds", kind);
  for (const selector of types === undefined ? [] : [types].flat()) {
    query.append("types", typeof selector === "string" ? selector : selector.name);
  }
  const suffix = query.size === 0 ? "" : `?${query.toString()}`;
  const { events } = await request<{ events: Envelope<SelectedPayload<Selector>>[] }>(
    await serverUrl(options.url),
    `/api/events${suffix}`,
  );
  return events.map((event) => reviveEnvelope(event));
}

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
  const query = new URLSearchParams({ type: typeof type === "string" ? type : type.name });
  const { event } = await request<{ event: Envelope<SelectedPayload<Selector>> | null }>(
    await serverUrl(options.url),
    `/api/events/last?${query.toString()}`,
  );
  return event === null ? undefined : reviveEnvelope(event);
}

// An override is trimmed like the resolved url is: a base ending in a slash
// would join into `//api/events`, which the server answers 404 for.
async function serverUrl(override: string | undefined): Promise<string> {
  return override === undefined ? await resolveStelisUrl() : trimTrailingSlash(override);
}

// A server that never answered is the failure a script hits most, a project
// whose `stelis start` is not running, and fetch calls that a TypeError.
async function request<T>(url: string, path: string, options?: JsonRequestOptions): Promise<T> {
  try {
    return await requestJson<T>(url, path, options);
  } catch (err) {
    if (err instanceof StelisError) throw err;
    throw new Error(
      `Cannot reach the Stelis server at ${url}. Is \`stelis start\` running? ` +
        `Point elsewhere with STELIS_URL.`,
      { cause: err },
    );
  }
}
