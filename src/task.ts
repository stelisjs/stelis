import type { z } from "zod";
import type { EventDef } from "./event.js";

// A task definition: the input schema plus the outcome events a worker may report.
export interface TaskSpec<Input extends z.ZodType = z.ZodType> {
  input: Input;
  onSuccess: EventDef;
  onAsk: EventDef;
  onFail: EventDef;
}

// A task contract. Calling it dispatches the task: the argument is validated
// against `input` and handed to the installed runtime. Carries the resolved
// contract so consumers can read the input schema and outcome events.
export interface TaskDef<Input extends z.ZodType = z.ZodType> {
  (input: z.infer<Input>): unknown;
  readonly input: Input;
  readonly onSuccess: EventDef;
  readonly onAsk: EventDef;
  readonly onFail: EventDef;
}

// Invoked on dispatch with the definition and already-validated input.
export type DispatchHook = (def: TaskDef, input: unknown) => unknown;

let dispatchHook: DispatchHook | undefined;

// Installs (or, with `undefined`, clears) the dispatch hook. Set by the runtime
// on startup; dispatching before then throws "no orchid runtime".
export function setDispatch(hook: DispatchHook | undefined): void {
  dispatchHook = hook;
}

/**
 * Defines a task: an input schema plus the outcome events a worker may report.
 *
 * The returned {@link TaskDef} is callable; calling it dispatches the task —
 * the argument is validated against `input` and handed to the installed runtime.
 */
export function task<Input extends z.ZodType>(spec: TaskSpec<Input>): TaskDef<Input> {
  const def = ((input: unknown): unknown => {
    if (dispatchHook === undefined) {
      throw new Error(
        "Cannot dispatch a task: no orchid runtime is installed. Tasks can only " +
          "be dispatched while an Orchid server is running.",
      );
    }
    return dispatchHook(def as TaskDef, spec.input.parse(input));
  }) as TaskDef<Input>;

  Object.assign(def, spec);

  return def;
}
