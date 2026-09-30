import type { EventLog } from "./event-log.js";
import type { Fold } from "../tasks/workflow.js";

export function createLogFold(log: EventLog): Fold {
  return async (reducer, initial, options = {}) => {
    let state = initial;
    const types = options.types?.map((type) => (typeof type === "string" ? type : type.name));
    for await (const event of log.read({ types, kinds: options.kinds }))
      state = reducer(state, event);
    return state;
  };
}
