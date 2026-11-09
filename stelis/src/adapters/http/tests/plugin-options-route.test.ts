import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { PluginOptions } from "../../../core/plugins/plugin-options.js";
import { EventLog } from "../../../core/events/event-log.js";
import { event, buildEventRegistry } from "../../../core/events/event.js";
import { projection } from "../../../core/events/projection.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { createStelisServer } from "../app.js";
import type { RunService } from "../../../core/runs/run-service.js";

test("lookups read settings without appending events and keep provider failures off the wire", async () => {
  const Saved = event("demo.Saved", z.object({ token: z.string() }));
  const events = buildEventRegistry({ Saved });
  const log = new EventLog({ store: new MemoryStore(), registry: events });
  await log.append(Saved.create({ token: "secret-token" }), { origin: "test" });
  const pluginOptions = new PluginOptions(
    [
      {
        name: "demo",
        events: { Saved },
        fieldOptions: {
          channels: async ({ getState }) => {
            const token = await getState(
              projection([Saved], {
                initial: () => "",
                reduce: (token, event) => (Saved.is(event) ? event.payload.token : token),
              }),
            );
            expect(token).toBe("secret-token");
            return [{ value: "42", label: "#general" }];
          },
          broken: async () => {
            throw new Error("Request headers: secret-token");
          },
        },
      },
    ],
    log,
  );
  const warnings: string[] = [];
  const server = createStelisServer({
    log,
    events,
    pluginOptions,
    runService: {} as RunService,
    warn: (message) => warnings.push(message),
  });
  const port = await server.listen(0);
  const get = (path: string) => fetch(`http://127.0.0.1:${port}/api/plugins/${path}`);
  try {
    const response = await get("demo/options/channels");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ options: [{ value: "42", label: "#general" }] });
    expect((await get("demo/options/toString")).status).toBe(404);
    expect((await get("missing/options/channels")).status).toBe(404);
    const error = await get("demo/options/broken");
    expect(error.status).toBe(500);
    expect(await error.text()).not.toContain("secret-token");
    expect(warnings.join(" ")).toContain("Request headers: secret-token");
    expect(await Array.fromAsync(log.read())).toHaveLength(1);
  } finally {
    await server.close();
  }
});
