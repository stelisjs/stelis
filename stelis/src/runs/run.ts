import type { z } from "zod";
import type { EventDef } from "../event-store/event.js";

export interface RunSpec<Input extends z.ZodObject = z.ZodObject> {
  input: Input;
  onSuccess: EventDef;
  onFail: EventDef;
}

export type RunDef<Input extends z.ZodObject = z.ZodObject> = Readonly<RunSpec<Input>>;

export const RESERVED_RUN_PREFIX = "stelis.";

export function defineRunType<Input extends z.ZodObject>(spec: RunSpec<Input>): RunDef<Input> {
  return { ...spec };
}
