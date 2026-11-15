import type { EventLog } from "./event-log.js";
import { getStateFrom, typeNames, type GetState } from "./projection.js";

export function createLogGetState(log: EventLog): GetState {
  return getStateFrom(async (reducer, initial, options) => {
    let state = initial;
    for await (const event of log.read({ types: typeNames(options.types), kinds: options.kinds })) {
      if (options.until && event.position > options.until.position) {
        break;
      }
      state = reducer(state, event);
    }
    return state;
  });
}
