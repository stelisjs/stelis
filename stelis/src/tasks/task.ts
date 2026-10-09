// `task()`: the contract of a run type, its input and the outcome events a run
// of it reports through.

import type { z } from "zod";
import type { EventDef } from "../event-store/event.js";

export interface TaskSpec<Input extends z.ZodObject = z.ZodObject> {
  input: Input;
  onSuccess: EventDef;
  onFail: EventDef;
}

export type TaskDef<Input extends z.ZodObject = z.ZodObject> = Readonly<TaskSpec<Input>>;

// The namespace of the run types Stelis ships.
export const RESERVED_TASK_PREFIX = "stelis.";

export function task<Input extends z.ZodObject>(spec: TaskSpec<Input>): TaskDef<Input> {
  return { ...spec };
}
