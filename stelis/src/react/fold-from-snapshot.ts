import {
  readsEntry,
  type Projection,
} from "../core/eventsourcing/definitions/projection.js";
import type { StelisSnapshot, StreamStart } from "./client.js";

export function foldFromSnapshot<State>(
  name: string,
  source: Projection<State, unknown>,
): (snapshot: Pick<StelisSnapshot, "events" | "start">) => State {
  const reads = readsEntry(source);
  let based: StreamStart | undefined | null = null;
  let state = source.initial();
  let folded = 0;
  return ({ events, start }) => {
    if (start !== based) {
      based = start;
      state = start === undefined ? source.initial() : startState(start, name);
      folded = 0;
    }
    for (; folded < events.length; folded++) {
      const entry = events[folded]!;
      if (reads(entry)) {
        state = source.reduce(state, entry);
      }
    }
    return state;
  };
}

function startState<State>(start: StreamStart, name: string): State {
  if (!Object.hasOwn(start.states, name)) {
    throw new Error(
      `The UI's "snapshots" in the config has no "${name}": spread stelisjs's channelSnapshots into it.`,
    );
  }
  return start.states[name] as State;
}
