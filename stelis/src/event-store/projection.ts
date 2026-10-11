import type { EntryDef } from "./command.js";
import type { Envelope, EventKind } from "./event.js";

export type Reducer<State> = (state: State, event: Envelope) => State;

export interface ProjectionSpec<State> {
  initial: () => State;
  reduce: Reducer<State>;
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
 * `initial` builds a fresh state for each fold, so `reduce` may mutate it.
 */
export function projection<State>(
  types: readonly (EntryDef | string)[],
  spec: ProjectionSpec<State>,
): Projection<State> {
  return { types, initial: spec.initial, reduce: spec.reduce };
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
