import type { z } from "zod";
import type { EventLog } from "./event-log.js";
import type { Fold } from "../tasks/workflow.js";

// The reducer sees references, as a UI's does, so only those the state keeps are fetched.
export function createLogFold(log: EventLog): Fold {
  return async (reducer, initial, options = {}) => {
    let state = initial;
    const types = options.types?.map((type) => (typeof type === "string" ? type : type.name));
    const refs = new Map<object, z.ZodType>();
    for await (const event of log.read({ types, kinds: options.kinds })) {
      for (const { value, schema } of log.storedSecrets(event)) {
        refs.set(value as object, schema);
      }
      state = reducer(state, event);
    }
    return refs.size === 0 ? state : log.resolveHeldSecrets(state, refs);
  };
}
