import type { Router } from "express";
import type { z } from "zod";
import { isReservedEventName } from "../../../core/events/event.js";
import { inspectInputSchema, type JsonSchema } from "../../../core/runs/schema-inspection.js";
import type { RouteDeps } from "../app.js";
import { HttpError } from "../errors.js";

export function triggerRoutes(
  router: Router,
  { triggers, events, commands, queryRegistry, triggerTemplates }: RouteDeps,
): void {
  router.get("/api/triggers", (_req, res) => {
    res.json(triggers?.snapshot() ?? { triggers: [], version: 0 });
  });

  router.put("/api/triggers", async (req, res) => {
    if (triggers === undefined) {
      throw new HttpError(404, "no_triggers", "This server keeps no triggers.");
    }
    res.json(await triggers.save(req.body));
  });

  const registry = {
    events: registryView(events),
    commands: registryView(commands ?? new Map()),
    queries: registryView(queryRegistry ?? new Map()),
    triggerTemplates: triggerTemplates ?? [],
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
