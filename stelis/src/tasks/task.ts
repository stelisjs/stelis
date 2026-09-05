// `task()`: the contract for a work item done outside the process, and the one
// dispatch path a call to it goes through.

import type { z } from "zod";
import type { EventDef } from "../event-store/event.js";

// A claimed task, as its prompt reads it. Generic in `Input` so a task's own
// `prompt` reaches its fields without casting them.
export interface TaskSnapshot<Input = Record<string, unknown>> {
  taskId: string;
  taskType: string;
  input: Input;
}

export type PromptRenderer<Input = Record<string, unknown>> = (
  task: TaskSnapshot<Input>,
) => string;

// A task's input schema, the outcome events a worker may report, and what a claim
// tells that worker. Input is always an object, and its fields are what a dispatch
// records.
export interface TaskSpec<Input extends z.ZodObject = z.ZodObject> {
  input: Input;
  onSuccess: EventDef;
  onFail: EventDef;
  // Handed to the worker verbatim; stelis contributes nothing to it, and it binds
  // nothing: the task only requires an outcome, so a human who claims one may tell
  // their own session anything. Optional, and left out it stays absent: nothing
  // stands in for it. Not every task is worked by an agent that has to be told
  // what to do in prose: for one whose type and input say it, the prompt would be
  // a restatement, and a workflow step's `command` that carries its own
  // instructions needs none either.
  prompt?: PromptRenderer<z.output<Input>>;
}

// A callable task contract: calling it validates the argument against `input`
// and dispatches. Also exposes the schema, outcome events and prompt.
//
// The argument is the schema's *input* type, so a field the schema defaults may
// be left out of a dispatch and filled in by the parse.
export interface TaskDef<Input extends z.ZodObject = z.ZodObject> {
  (input: z.input<Input>): unknown;
  readonly input: Input;
  readonly onSuccess: EventDef;
  readonly onFail: EventDef;
  readonly prompt?: PromptRenderer<z.output<Input>>;
}

// The task-type namespace Stelis owns: the types of the tasks it ships itself.
// A config `tasks` key may not use it, and an unfiltered claim skips these types
// so work meant for a human is only taken by naming its type.
export const RESERVED_TASK_PREFIX = "stelis.";

export function isReservedTaskType(taskType: string): boolean {
  return taskType.startsWith(RESERVED_TASK_PREFIX);
}

// Lineage a scope-bound registry stamps onto a dispatch (see `bindTasks`). A
// direct, unbound dispatch supplies none of it, so the event is a root event.
export interface DispatchMetadata {
  origin: string;
  workflowId?: string;
  causationId?: string;
  correlationId?: string;
}

// Invoked on dispatch with the definition and validated input, plus the lineage
// to stamp when the dispatch is scope-bound.
export type DispatchHook = (
  def: TaskDef,
  input: Record<string, unknown>,
  metadata?: DispatchMetadata,
) => unknown;

let dispatchHook: DispatchHook | undefined;

// Installs (or, with `undefined`, clears) the dispatch hook. Set by the runtime
// on startup; dispatching before then throws "no stelis runtime".
export function setDispatch(hook: DispatchHook | undefined): void {
  dispatchHook = hook;
}

/**
 * The one dispatch path for both a direct task call and a `bindTasks` call:
 * validates `input`, then hands it to the runtime with `metadata` when supplied.
 * A missing runtime or invalid input surfaces as a synchronous throw, before any
 * append.
 */
export function dispatchTask(
  def: TaskDef,
  input: unknown,
  metadata?: DispatchMetadata,
): unknown {
  if (dispatchHook === undefined) {
    throw new Error(
      "Cannot dispatch a task: no stelis runtime is installed. Tasks can only " +
        "be dispatched while an Stelis server is running.",
    );
  }
  const parsed = def.input.parse(input);
  return metadata === undefined
    ? dispatchHook(def, parsed)
    : dispatchHook(def, parsed, metadata);
}

/**
 * Defines a task. The returned {@link TaskDef} is callable; calling it validates
 * the argument against `input` and dispatches.
 */
export function task<Input extends z.ZodObject>(spec: TaskSpec<Input>): TaskDef<Input> {
  const def = ((input: z.input<Input>): unknown => dispatchTask(def, input)) as TaskDef<Input>;

  Object.assign(def, spec);

  return def;
}
