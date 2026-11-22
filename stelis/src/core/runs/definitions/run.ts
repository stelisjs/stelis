import type { z } from "zod";

export interface RunSpec<Tags extends z.ZodObject = z.ZodObject> {
  tags: Tags;
  success: z.ZodObject;
  failure: z.ZodObject;
}

export type RunDef<Tags extends z.ZodObject = z.ZodObject> = Readonly<
  RunSpec<Tags>
>;

export const RESERVED_RUN_PREFIX = "stelis.";

export function defineRunType<Tags extends z.ZodObject>(
  spec: RunSpec<Tags>,
): RunDef<Tags> {
  return { ...spec };
}
