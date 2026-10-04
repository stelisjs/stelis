import { expect, test } from "vitest";
import { z } from "zod";
import { buildCommandRegistry, command } from "../../event-store/command.js";
import { buildEventRegistry, event } from "../../event-store/event.js";
import type { EventLog } from "../../event-store/event-log.js";
import { SendChatMessage, SendBotReply, stelisCommands, stelisEvents } from "../../stelisEvents.js";
import type { TaskService } from "../../tasks/task-service.js";
import { createStelisServer } from "../server.js";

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
    taskService: {} as TaskService,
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
    expect(body.events.map((entry) => entry.name)).toContain("stelis.TaskSucceeded");
    expect(body.commands).toEqual([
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
        schema: expect.objectContaining({ required: ["chatId", "taskId", "content"] }),
      },
    ]);
  } finally {
    await server.close();
  }
});
