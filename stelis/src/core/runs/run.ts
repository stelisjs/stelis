import type { z } from "zod";
import type { EventDef } from "../events/event.js";

export interface RunSpec<Tags extends z.ZodObject = z.ZodObject> {
  tags: Tags;
  onSuccess: EventDef;
  onFail: EventDef;
}

export type RunDef<Tags extends z.ZodObject = z.ZodObject> = Readonly<RunSpec<Tags>>;

export const RESERVED_RUN_PREFIX = "stelis.";

export function defineRunType<Tags extends z.ZodObject>(spec: RunSpec<Tags>): RunDef<Tags> {
  return { ...spec };
}
