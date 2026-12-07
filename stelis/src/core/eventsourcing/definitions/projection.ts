import { isCommandDef, type EntryDef } from "./command.js";
import type { EventUnion } from "./event-union.js";
import { type Envelope, type EventKind, isEventDef } from "./event.js";

export type Reducer<State, Event = Envelope> = (
  state: State,
  event: Event,
) => State;

const unionReducers = new WeakMap<Reducer<unknown>, Function>();

export interface ProjectionSpec<State, Event = Envelope> {
  initial: () => State;
  reduce: Reducer<State, Event>;
}

export interface UnionProjectionSpec<State, Event> {
  initial: () => State;
  reduce: (state: State, event: Event, envelope: Envelope) => State;
}

/** Getters declared next to `initial` and `reduce`, each turning the state into a function. */
export type GetterSpec<State> = Record<
  string,
  (state: State, ...rest: never[]) => unknown
>;

type SpecKey = "initial" | "reduce";

/** What `getState` adds to the state: each getter's result, bound to the state it was read from. */
export type Bound<Getters> = {
  [Name in keyof Getters]: Getters[Name] extends (state: never) => infer Result
    ? Result
    : never;
};

export interface Projection<State, Getters = {}> extends ProjectionSpec<State> {
  readonly types: readonly (EntryDef | string)[];
  readonly getters?: Getters;
}

/**
 * A reducer with the event types it reads, shared by every module that reads it:
 *
 * ```ts
 * const recordedIds = projection([MessageReceived], {
 *   initial: () => new Set<string>(),
 *   reduce: (ids, event) => (MessageReceived.is(event) ? ids.add(event.payload.id) : ids),
 * });
 * const recorded = await context.getState(recordedIds, { until: trigger });
 * ```
 *
 * Given an `eventUnion` instead, `reduce` receives each event parsed into that union,
 * and the envelope it came in for its `timestamp` and the rest:
 *
 * ```ts
 * const OrderEvent = eventUnion(OrderPlaced, OrderShipped);
 * const orders = projection(OrderEvent, { initial: () => [], reduce: reduceOrders });
 * ```
 *
 * Any other key is a getter, `(state) => fn`. `getState` returns the state with each
 * getter already called on it:
 *
 * ```ts
 * const orders = projection(OrderEvent, {
 *   initial: () => ({}) as Record<string, Order>,
 *   reduce: reduceOrders,
 *   findOrder: (state) => (id: string) => state[id],
 * });
 * const { findOrder } = await context.getState(orders);
 * ```
 *
 * `initial` builds a fresh state for each read, so `reduce` may mutate it.
 */
export function projection<State, Event, Spec extends GetterSpec<State>>(
  union: EventUnion<Event>,
  spec: Spec & UnionProjectionSpec<State, Event>,
): Projection<State, Omit<Spec, SpecKey>>;
export function projection<State, Spec extends GetterSpec<State>>(
  types: readonly (EntryDef | string)[],
  spec: Spec & ProjectionSpec<State>,
): Projection<State, Omit<Spec, SpecKey>>;
export function projection(
  source: EventUnion | readonly (EntryDef | string)[],
  spec: UnionProjectionSpec<unknown, never> & GetterSpec<unknown>,
): Projection<unknown, GetterSpec<unknown>> {
  const { initial, reduce, ...getters } = spec;
  if (isEventUnion(source)) {
    const reduceEvent = reduce as UnionProjectionSpec<
      unknown,
      unknown
    >["reduce"];
    const reduceEntry: Reducer<unknown> = (state, event) =>
      reduceEvent(state, source.parse(event), event);
    unionReducers.set(reduceEntry, reduceEvent);
    return {
      types: source.events.filter(
        (def) => isEventDef(def) || isCommandDef(def),
      ),
      initial,
      reduce: reduceEntry,
      getters,
    };
  }
  return {
    types: source,
    initial,
    reduce: reduce as Reducer<unknown>,
    getters,
  };
}

export function projectionCode(source: Projection<any, any>): string {
  return [
    ...source.types.map((type) =>
      typeof type === "string"
        ? type
        : `${type.kind}:${type.name}@${isEventDef(type) ? type.version : 1}`,
    ),
    String(source.initial),
    String(unionReducers.get(source.reduce) ?? source.reduce),
  ].join("\n");
}

export function isProjection(
  value: unknown,
): value is Projection<unknown, unknown> {
  return (
    typeof value === "object" &&
    value !== null &&
    Array.isArray((value as Projection<unknown>).types) &&
    typeof (value as Projection<unknown>).initial === "function" &&
    typeof (value as Projection<unknown>).reduce === "function"
  );
}

function isEventUnion(
  source: EventUnion | readonly (EntryDef | string)[],
): source is EventUnion {
  return !Array.isArray(source);
}

export interface ReadOptions {
  types?: readonly (EntryDef | string)[];
  kinds?: EventKind[];
}

export interface GetStateOptions {
  /** The last event reduced, inclusive. */
  until?: Pick<Envelope, "position">;
  /** Reduces only the events of this stream. */
  streamId?: string;
}

export interface GetState {
  <State, Getters = {}>(
    projection: Projection<State, Getters>,
    options?: GetStateOptions,
  ): Promise<State & Bound<Getters>>;
}

export type StateRead = <State>(
  reducer: Reducer<State>,
  initial: State,
  options: ReadOptions & GetStateOptions,
) => Promise<State>;

export function getStateFrom(read: StateRead): GetState {
  return async <State, Getters>(
    source: Projection<State, Getters>,
    options?: GetStateOptions,
  ) => {
    const state = await read(source.reduce, source.initial(), {
      types: source.types,
      kinds: kindsOf(source.types),
      ...options,
    });
    return bindGetters(source, state);
  };
}

export function bindGetters<State, Getters>(
  source: Projection<State, Getters>,
  state: State,
): State & Bound<Getters> {
  const getters = Object.entries(source.getters ?? {}) as [
    string,
    (state: State) => unknown,
  ][];
  if (getters.length === 0) {
    return state as State & Bound<Getters>;
  }
  const bound = Object.fromEntries(
    getters.map(([name, getter]) => [name, getter(state)]),
  );
  return { ...state, ...bound } as State & Bound<Getters>;
}

export function kindsOf(types: readonly (EntryDef | string)[]): EventKind[] {
  return types.some(isCommandDef) ? ["event", "command"] : ["event"];
}

export function readsEntry(
  source: Pick<Projection<unknown>, "types">,
): (entry: Envelope) => boolean {
  const types = new Set(typeNames(source.types));
  const kinds = new Set(kindsOf(source.types));
  return (entry) => types.has(entry.type) && kinds.has(entry.kind);
}

export function typeNames(types: ReadOptions["types"]): string[] | undefined {
  return types?.map((type) => (typeof type === "string" ? type : type.name));
}
