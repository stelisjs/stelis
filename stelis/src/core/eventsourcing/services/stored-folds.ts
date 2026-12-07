import { hashText } from "../../../shared/hash.js";
import { reason } from "../../../shared/reason.js";
import type { Envelope } from "../definitions/event.js";
import {
  bindGetters,
  kindsOf,
  projectionCode,
  typeNames,
  type GetState,
  type GetStateOptions,
  type Projection,
} from "../definitions/projection.js";
import type {
  ProjectionStates,
  StoredProjection,
} from "../ports/projection-states.js";
import type { EventLog } from "./event-log.js";

export interface FoldScope {
  name: string;
  reads(entry: Envelope): boolean;
}

export interface StoredFolds {
  getState: GetState;
  stateAt(
    source: Projection<any, any>,
    position: number,
    scope?: FoldScope,
  ): Promise<unknown>;
}

const EVERY_ENTRY: FoldScope = { name: "", reads: () => true };

export function storedFolds(
  log: EventLog,
  states: ProjectionStates,
  warn: (message: string) => void = () => {},
): StoredFolds {
  const kept = new Map<string, StoredProjection>();
  const turns = new Map<string, Promise<unknown>>();

  const keyOf = (source: Projection<unknown, unknown>, scope: FoldScope) =>
    `${hashText(projectionCode(source))}${scope.name === "" ? "" : `:${scope.name}`}`;

  const inTurn = <T>(key: string, work: () => Promise<T>): Promise<T> => {
    const turn = (turns.get(key) ?? Promise.resolve()).then(work);
    const settled = turn.catch(() => {});
    turns.set(key, settled);
    void settled.then(() => {
      if (turns.get(key) === settled) {
        turns.delete(key);
      }
    });
    return turn;
  };

  const current = async (
    source: Projection<unknown, unknown>,
    key: string,
  ): Promise<StoredProjection> => {
    const known = kept.get(key);
    if (known !== undefined) {
      return known;
    }
    let loaded: StoredProjection | undefined;
    try {
      loaded = await states.load(key);
    } catch (err) {
      warn(
        `The kept state of a projection could not be read, so it folds from position 0: ${reason(err)}`,
      );
    }
    const start = loaded ?? { position: 0, state: source.initial() };
    kept.set(key, start);
    return start;
  };

  const fold = async (
    source: Projection<unknown, unknown>,
    from: StoredProjection,
    reads: (entry: Envelope) => boolean,
    upTo: number | undefined,
    streamId?: string,
  ): Promise<StoredProjection> => {
    let { position, state } = from;
    for await (const entry of log.read({
      fromPosition: position,
      types: typeNames(source.types),
      kinds: kindsOf(source.types),
      streamId,
    })) {
      if (upTo !== undefined && entry.position > upTo) {
        break;
      }
      if (reads(entry)) {
        state = source.reduce(state, entry);
      }
      position = entry.position;
    }
    return {
      position: upTo === undefined ? position : Math.max(position, upTo),
      state,
    };
  };

  const advance = (
    source: Projection<unknown, unknown>,
    scope: FoldScope,
    upTo?: number,
  ): Promise<StoredProjection | undefined> => {
    const key = keyOf(source, scope);
    return inTurn(key, async () => {
      const before = await current(source, key);
      if (upTo !== undefined && before.position > upTo) {
        return undefined;
      }
      let after: StoredProjection;
      try {
        after = await fold(source, before, scope.reads, upTo);
      } catch (err) {
        kept.delete(key);
        throw err;
      }
      kept.set(key, after);
      if (after.position !== before.position) {
        await states
          .save(key, after)
          .catch((err: unknown) =>
            warn(`Keeping the state of a projection failed: ${reason(err)}`),
          );
      }
      return after;
    });
  };

  const fromStart = async (
    source: Projection<unknown, unknown>,
    scope: FoldScope,
    upTo: number,
  ): Promise<unknown> =>
    (
      await fold(
        source,
        { position: 0, state: source.initial() },
        scope.reads,
        upTo,
      )
    ).state;

  const getState = (async <State, Getters>(
    source: Projection<State, Getters>,
    options?: GetStateOptions,
  ) => {
    const projection = source as Projection<unknown, unknown>;
    const until = options?.until?.position;
    if (options?.streamId !== undefined) {
      const { state } = await fold(
        projection,
        { position: 0, state: source.initial() },
        EVERY_ENTRY.reads,
        until,
        options.streamId,
      );
      return bindGetters(source, state as State);
    }
    if (until === undefined) {
      const { state } = (await advance(projection, EVERY_ENTRY))!;
      return bindGetters(source, structuredClone(state) as State);
    }
    const key = keyOf(projection, EVERY_ENTRY);
    const known = await inTurn(key, async () => {
      const { position, state } = await current(projection, key);
      return { position, state: structuredClone(state) };
    });
    const state =
      known.position <= until
        ? (await fold(projection, known, EVERY_ENTRY.reads, until)).state
        : await fromStart(projection, EVERY_ENTRY, until);
    return bindGetters(source, state as State);
  }) as GetState;

  return {
    getState,
    async stateAt(source, position, scope = EVERY_ENTRY) {
      const advanced = await advance(source, scope, position);
      return advanced === undefined
        ? fromStart(source, scope, position)
        : structuredClone(advanced.state);
    },
  };
}
