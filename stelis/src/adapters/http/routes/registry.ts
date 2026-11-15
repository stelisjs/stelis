import type { Router } from "express";
import type { z } from "zod";
import { isReservedEventName } from "../../../core/events/event.js";
import { inspectInputSchema, type JsonSchema } from "../../../core/runs/schema-inspection.js";
import type { RouteDeps } from "../app.js";

export function registryRoutes(
  router: Router,
  { events, commands, queryRegistry }: RouteDeps,
): void {
  const registry = {
    events: registryView(events),
    commands: registryView(commands ?? new Map()),
    queries: registryView(queryRegistry ?? new Map()),
  };
  router.get("/api/registry", (_req, res) => {
    res.json(registry);
  });
}

function registryView(
  definitions: ReadonlyMap<string, { name: string; schema: z.ZodType }>,
): { name: string; schema: JsonSchema }[] {
  return [...definitions.values()]
    .map((def) => ({ name: def.name, schema: inspectInputSchema(def.schema).schema }))
    .sort((a, b) => Number(isReservedEventName(a.name)) - Number(isReservedEventName(b.name)));
}
