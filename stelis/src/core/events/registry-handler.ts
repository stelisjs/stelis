import type { z } from "zod";
import type { CommandRegistry, QueryRegistry } from "./command.js";
import { isReservedEventName, type EventRegistry } from "./event.js";
import { defineHandler, type QueryHandlerDef } from "../runs/reaction.js";
import { inspectInputSchema, type JsonSchema } from "../runs/schema-inspection.js";
import { ReadRegistry } from "../system/stelis-events.js";

export function registryHandler(registries: {
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
}): QueryHandlerDef {
  return defineHandler({
    trigger: ReadRegistry,
    handler: async () => ({
      events: registryView(registries.events),
      commands: registryView(registries.commands),
      queries: registryView(registries.queries),
    }),
  });
}

function registryView(
  definitions: ReadonlyMap<string, { name: string; schema: z.ZodType }>,
): { name: string; schema: JsonSchema }[] {
  return [...definitions.values()]
    .map((def) => ({ name: def.name, schema: inspectInputSchema(def.schema).schema }))
    .sort((a, b) => Number(isReservedEventName(a.name)) - Number(isReservedEventName(b.name)));
}
