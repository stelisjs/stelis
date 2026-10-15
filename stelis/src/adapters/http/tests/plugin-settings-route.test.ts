import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { EventLog } from "../../../core/events/event-log.js";
import type { RunService } from "../../../core/runs/run-service.js";
import { PluginSettings } from "../../../core/plugins/plugin-settings.js";
import { createStelisServer } from "../app.js";
import { event, buildEventRegistry } from "../../../core/events/event.js";
import { MemoryStore } from "../../../testing/memory-store.js";

test("plugin routes validate settings, redact credentials, and reject foreign-origin writes", async () => {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({
      token: z.string().min(1).meta({ writeOnly: true }),
      count: z.number().min(1).default(2),
    }),
  );
  const events = buildEventRegistry({ SettingsChanged });
  const log = new EventLog({ store: new MemoryStore(), registry: events });
  const pluginSettings = new PluginSettings(
    [{ name: "demo", events: { SettingsChanged }, userSettings: SettingsChanged }],
    log,
  );
  const server = createStelisServer({
    log,
    events,
    runService: {} as RunService,
    pluginSettings,
  });
  const port = await server.listen(0);
  const url = `http://127.0.0.1:${port}`;
  const save = (values: unknown, origin = "http://localhost:1235", name = "demo") =>
    fetch(`${url}/api/plugins/${name}/settings`, {
      method: "POST",
      headers: { "content-type": "application/json", origin },
      body: JSON.stringify({ values }),
    });
  try {
    const initial = await (await fetch(`${url}/api/plugins`)).json();
    expect(initial.plugins[0]).toMatchObject({
      name: "demo",
      configured: false,
      schema: { properties: { count: { default: 2 } } },
    });
    expect((await save({ token: "secret" }, "https://foreign.example")).status).toBe(403);
    const invalid = await save({ token: "", count: 0 });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.details).toEqual(
      expect.arrayContaining([expect.objectContaining({ path: ["token"] })]),
    );
    const valid = await save({ token: "secret", count: 3 });
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({
      values: { count: 3 },
      savedSecrets: { token: expect.any(String) },
    });
    expect(await (await fetch(`${url}/api/plugins`)).text()).not.toContain('"secret"');
    expect((await save({ count: 4 })).status).toBe(200);
    expect(await log.readLast(SettingsChanged.name)).toMatchObject({
      payload: { token: "secret", count: 4 },
      origin: "ui:plugin-settings",
    });
    expect(await Array.fromAsync(log.read())).toHaveLength(2);
    expect((await save({}, "http://localhost", "missing")).status).toBe(404);
  } finally {
    await server.close();
  }
});
