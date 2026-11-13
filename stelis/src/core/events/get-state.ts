import type { z } from "zod";
import type { EventLog } from "./event-log.js";
import { getStateFrom, typeNames, type GetState } from "./projection.js";

export function createLogGetState(log: EventLog): GetState {
  return getStateFrom(async (reducer, initial, options) => {
    let state = initial;
    const refs = new Map<object, z.ZodType>();
    for await (const event of log.read({ types: typeNames(options.types), kinds: options.kinds })) {
      if (options.until && event.position > options.until.position) {
        break;
      }
      for (const { value, schema } of log.storedSecrets(event)) {
        refs.set(value as object, schema);
      }
      state = reducer(state, event);
    }
    return refs.size === 0 ? state : log.resolveHeldSecrets(state, refs);
  });
}
