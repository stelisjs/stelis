import { z } from "zod";

export const Filter = z.enum(["active", "completed", "archived"]);
export type Filter = z.infer<typeof Filter>;
