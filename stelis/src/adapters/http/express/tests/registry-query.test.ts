import { expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  command,
  query,
} from "../../../../core/eventsourcing/definitions/command.js";
import {
  buildEventRegistry,
  event,
} from "../../../../core/eventsourcing/definitions/event.js";
import type { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import { Queries } from "../../../../core/eventsourcing/services/queries.js";
import { registryHandler } from "../../../../core/eventsourcing/handlers/registry-handler.js";
import {
  ReadRegistry,
  SendChatMessage,
  stelisCommands,
  stelisQueries,
} from "../../../../core/system/commands/stelis-commands.js";
import { stelisEvents } from "../../../../core/system/events/stelis-events.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { createStelisServer } from "../app.js";

test("stelis.ReadRegistry lists project definitions before system ones, with input JSON Schema", async () => {
  const RecipeAdded = event("RecipeAdded", z.object({ title: z.string() }));
  const AddRecipe = command(
    "AddRecipe",
    z.object({ title: z.string(), servings: z.number() }),
  );
  const ReadRecipes = query("ReadRecipes", z.object({ tag: z.string() }));
  const queries = new Map([
    ...buildQueryRegistry({ ReadRecipes }),
    ...buildQueryRegistry(stelisQueries),
  ]);
  const server = createStelisServer({
    log: {} as EventLog,
    queries: new Queries({
      queries,
      handlers: [
        registryHandler({
          events: new Map([
            ...buildEventRegistry({ RecipeAdded }),
            ...buildEventRegistry(stelisEvents),
          ]),
          commands: new Map([
            ...buildCommandRegistry(stelisCommands),
            ...buildCommandRegistry({ AddRecipe }),
          ]),
          queries,
        }),
      ],
      getState: async () => {
        throw new Error("no state here");
      },
    }),
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(
      `http://127.0.0.1:${port}/api/queries/${ReadRegistry.name}`,
    );
    expect(response.status).toBe(200);
    const body = (await response.json()) as Record<
      "events" | "commands" | "queries",
      { name: string; schema: { properties?: Record<string, unknown> } }[]
    >;
    expect(body.events[0]).toMatchObject({
      name: "RecipeAdded",
      schema: { type: "object", properties: { title: { type: "string" } } },
    });
    expect(
      body.events.slice(1).every((entry) => entry.name.startsWith("stelis.")),
    ).toBe(true);
    expect(body.events.map((entry) => entry.name)).toContain(
      "stelis.RunSucceeded",
    );
    expect(body.commands[0]).toEqual({
      name: "AddRecipe",
      schema: expect.objectContaining({
        properties: { title: { type: "string" }, servings: { type: "number" } },
      }),
    });
    expect(body.commands.slice(1).map((entry) => entry.name)).toEqual(
      Object.values(stelisCommands).map((def) => def.name),
    );
    expect(body.commands).toContainEqual({
      name: SendChatMessage.name,
      schema: expect.objectContaining({ required: ["bot", "content"] }),
    });
    expect(body.queries[0]).toMatchObject({
      name: "ReadRecipes",
      schema: { properties: { tag: { type: "string" } } },
    });
    expect(body.queries.map((entry) => entry.name)).toContain(
      ReadRegistry.name,
    );
  } finally {
    await server.close();
  }
});
