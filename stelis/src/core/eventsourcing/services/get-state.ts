import type { EventLog } from "./event-log.js";
import type { Envelope } from "../definitions/event.js";
import {
  bindGetters,
  getStateFrom,
  kindsOf,
  typeNames,
  type GetState,
  type GetStateOptions,
  type Projection,
} from "../definitions/projection.js";

interface Kept {
  state: unknown;
  position: number;
}

export function createLogGetState(
  log: EventLog,
  cached: readonly Projection<any, any>[] = [],
): GetState {
  const fold = getStateFrom(async (reducer, initial, options) => {
    let state = initial;
    for await (const event of log.read({
      types: typeNames(options.types),
      kinds: options.kinds,
      streamId: options.streamId,
    })) {
      if (options.until && event.position > options.until.position) {
        break;
      }
      state = reducer(state, event);
    }
    return state;
  });
  const cachedSet = new Set<Projection<any, any>>(cached);
  const states = new Map<Projection<any, any>, Kept>();

  async function readKept<State, Getters>(
    source: Projection<State, Getters>,
  ): Promise<State> {
    let kept = states.get(source);
    if (kept === undefined) {
      kept = { state: source.initial(), position: 0 };
      states.set(source, kept);
    }
    const events: Envelope[] = [];
    for await (const event of log.read({
      fromPosition: kept.position,
      types: typeNames(source.types),
      kinds: kindsOf(source.types),
    })) {
      events.push(event);
    }
    if (states.get(source) !== kept) {
      return readKept(source);
    }
    try {
      for (const event of events) {
        if (event.position > kept.position) {
          kept.state = source.reduce(kept.state as State, event);
          kept.position = event.position;
        }
      }
    } catch (error) {
      states.delete(source);
      throw error;
    }
    return structuredClone(kept.state as State);
  }

  return (async <State, Getters>(
    source: Projection<State, Getters>,
    options?: GetStateOptions,
  ) => {
    if (
      !cachedSet.has(source) ||
      options?.until ||
      options?.streamId !== undefined
    ) {
      return fold(source, options);
    }
    return bindGetters(source, await readKept(source));
  }) as GetState;
}
