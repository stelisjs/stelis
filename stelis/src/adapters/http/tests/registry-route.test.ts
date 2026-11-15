import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildCommandRegistry, command } from "../../../core/events/command.js";
import { buildEventRegistry, event } from "../../../core/events/event.js";
import type { EventLog } from "../../../core/events/event-log.js";
import {
  SendChatMessage,
  SendBotReply,
  stelisCommands,
  stelisEvents,
} from "../../../core/system/stelis-events.js";
import type { RunService } from "../../../core/runs/run-service.js";
import { createStelisServer } from "../app.js";

test("GET /api/registry lists project definitions before system ones, with input JSON Schema", async () => {
  const RecipeAdded = event("RecipeAdded", z.object({ title: z.string() }));
  const AddRecipe = command("AddRecipe", z.object({ title: z.string(), servings: z.number() }));
  const triggerTemplates = [
    {
      name: "recipe",
      title: "Recipe added",
      trigger: {
        on: { kind: "event" as const, type: "RecipeAdded" },
        dispatch: { type: "AddRecipe", payload: { title: "{{payload.title}}", servings: 2 } },
      },
    },
  ];
  const server = createStelisServer({
    log: {} as EventLog,
    events: new Map([...buildEventRegistry(stelisEvents), ...buildEventRegistry({ RecipeAdded })]),
    commands: new Map([
      ...buildCommandRegistry(stelisCommands),
      ...buildCommandRegistry({ AddRecipe }),
    ]),
    triggerTemplates,
    runService: {} as RunService,
  });
  const port = await server.listen(0);
  try {
    const response = await fetch(`http://127.0.0.1:${port}/api/registry`);
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      events: { name: string; schema: { properties?: Record<string, unknown> } }[];
      commands: { name: string; schema: { properties?: Record<string, unknown> } }[];
      triggerTemplates: unknown[];
    };
    expect(body.triggerTemplates).toEqual(triggerTemplates);
    expect(body.events[0]).toMatchObject({
      name: "RecipeAdded",
      schema: { type: "object", properties: { title: { type: "string" } } },
    });
    expect(body.events.slice(1).every((entry) => entry.name.startsWith("stelis."))).toBe(true);
    expect(body.events.map((entry) => entry.name)).toContain("stelis.RunSucceeded");
    expect(body.commands.map((entry) => entry.name)).toEqual([
      "AddRecipe",
      ...Object.values(stelisCommands).map((def) => def.name),
    ]);
    expect(body.commands.slice(0, 3)).toEqual([
      {
        name: "AddRecipe",
        schema: expect.objectContaining({
          properties: { title: { type: "string" }, servings: { type: "number" } },
        }),
      },
      {
        name: SendChatMessage.name,
        schema: expect.objectContaining({ required: ["bot", "content"] }),
      },
      {
        name: SendBotReply.name,
        schema: expect.objectContaining({ required: ["chatId", "runId", "content"] }),
      },
    ]);
  } finally {
    await server.close();
  }
});
