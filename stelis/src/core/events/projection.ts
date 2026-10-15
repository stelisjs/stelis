import type { EntryDef } from "./command.js";
import type { EventUnion } from "./event-union.js";
import { type Envelope, type EventKind, isEventDef } from "./event.js";

export type Reducer<State, Event = Envelope> = (state: State, event: Event) => State;

export interface ProjectionSpec<State, Event = Envelope> {
  initial: () => State;
  reduce: Reducer<State, Event>;
}

export interface Projection<State> extends ProjectionSpec<State> {
  readonly types: readonly (EntryDef | string)[];
}

/**
 * A reducer with the event types it reads, shared by every module that folds it:
 *
 * ```ts
 * const recordedIds = projection([MessageReceived], {
 *   initial: () => new Set<string>(),
 *   reduce: (ids, event) => (MessageReceived.is(event) ? ids.add(event.payload.id) : ids),
 * });
 * const recorded = await context.fold(recordedIds, { until: trigger });
 * ```
 *
 * Given an `eventUnion` instead, `reduce` receives each event parsed into that union:
 *
 * ```ts
 * const OrderEvent = eventUnion(OrderPlaced, OrderShipped);
 * const orders = projection(OrderEvent, { initial: () => [], reduce: reduceOrders });
 * ```
 *
 * `initial` builds a fresh state for each fold, so `reduce` may mutate it.
 */
export function projection<State, Event>(
  union: EventUnion<Event>,
  spec: ProjectionSpec<State, Event>,
): Projection<State>;
export function projection<State>(
  types: readonly (EntryDef | string)[],
  spec: ProjectionSpec<State>,
): Projection<State>;
export function projection<State>(
  source: EventUnion | readonly (EntryDef | string)[],
  spec: ProjectionSpec<State, never>,
): Projection<State> {
  if (isEventUnion(source)) {
    const reduce = spec.reduce as Reducer<State, unknown>;
    return {
      types: source.events.filter(isEventDef),
      initial: spec.initial,
      reduce: (state, event) => reduce(state, source.parse(event)),
    };
  }
  return { types: source, initial: spec.initial, reduce: spec.reduce as Reducer<State> };
}

function isEventUnion(source: EventUnion | readonly (EntryDef | string)[]): source is EventUnion {
  return !Array.isArray(source);
}

export interface FoldOptions {
  types?: readonly (EntryDef | string)[];
  kinds?: EventKind[];
}

export interface ProjectionFoldOptions {
  /** The last event folded, inclusive. */
  until?: Pick<Envelope, "position">;
}

export interface Fold {
  <State>(projection: Projection<State>, options?: ProjectionFoldOptions): Promise<State>;
  <State>(reducer: Reducer<State>, initial: State, options?: FoldOptions): Promise<State>;
}

export type FoldRead = <State>(
  reducer: Reducer<State>,
  initial: State,
  options: FoldOptions & ProjectionFoldOptions,
) => Promise<State>;

export function foldFrom(read: FoldRead): Fold {
  return (<State>(
    source: Projection<State> | Reducer<State>,
    initialOrOptions?: State | ProjectionFoldOptions,
    options: FoldOptions = {},
  ) =>
    typeof source === "function"
      ? read(source, initialOrOptions as State, options)
      : read(source.reduce, source.initial(), {
          types: source.types,
          ...(initialOrOptions as ProjectionFoldOptions | undefined),
        })) as Fold;
}

export function typeNames(types: FoldOptions["types"]): string[] | undefined {
  return types?.map((type) => (typeof type === "string" ? type : type.name));
}
