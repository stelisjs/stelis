import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";
import { PluginSettings } from "../../../../core/plugins/services/plugin-settings.js";
import { createStelisServer } from "../app.js";
import {
  event,
  buildEventRegistry,
} from "../../../../core/eventsourcing/definitions/event.js";
import { MemoryStore } from "../../../../testing/memory-store.js";
import { buildQueryRegistry } from "../../../../core/eventsourcing/definitions/command.js";
import { createLogGetState } from "../../../../core/eventsourcing/services/get-state.js";
import { Queries } from "../../../../core/eventsourcing/services/queries.js";
import { pluginHandlers } from "../../../../core/plugins/handlers/plugin-handlers.js";
import {
  ListPlugins,
  stelisQueries,
} from "../../../../core/system/commands/stelis-commands.js";

test("plugin routes validate settings and reject foreign-origin writes", async () => {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({
      token: z.string().min(1),
      count: z.number().min(1).default(2),
    }),
  );
  const events = buildEventRegistry({ SettingsChanged });
  const log = new EventLog({ store: new MemoryStore(), registry: events });
  const pluginSettings = new PluginSettings(
    [
      {
        name: "demo",
        events: { SettingsChanged },
        userSettings: SettingsChanged,
      },
    ],
    log,
  );
  const server = createStelisServer({
    log,
    runService: {} as RunService,
    pluginSettings,
    queries: new Queries({
      queries: buildQueryRegistry(stelisQueries),
      handlers: pluginHandlers(pluginSettings, undefined),
      getState: createLogGetState(log),
    }),
  });
  const port = await server.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const save = (
    values: unknown,
    origin = "http://localhost:1235",
    name = "demo",
  ) =>
    fetch(`${url}/api/plugins/${name}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ values }),
    });
  try {
    const initial = await (
      await fetch(`${url}/api/queries/${ListPlugins.name}`)
    ).json();
    expect(initial.plugins[0]).toMatchObject({
      name: "demo",
      configured: false,
      schema: { properties: { count: { default: 2 } } },
    });
    expect(
      (await save({ token: "token" }, "https://foreign.example")).status,
    ).toBe(403);
    const invalid = await save({ token: "", count: 0 });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ["token"] })]),
    );
    const valid = await save({ token: "token", count: 3 });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({
      values: { token: "token", count: 3 },
    });
    expect((await save({ token: "token", count: 4 })).status).toBe(200);
    expect(await log.readLast(SettingsChanged.name)).toMatchObject({
      payload: { token: "token", count: 4 },
      origin: "ui:plugin-settings",
    });
    expect(await Array.fromAsync(log.read())).toHaveLength(2);
    expect((await save({}, "http://localhost", "missing")).status).toBe(404);
  } finally {
    await server.close();
  }
});
