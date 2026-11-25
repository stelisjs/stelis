import type { StageName } from "../events/schema.ts";
import type { Issue } from "../projections/issues.ts";

export function modelFlags({ models }: Issue, stage: StageName): string[] {
  const model = models[stage];
  return model === undefined ? [] : ["--model", model];
}
