import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { PluginOptions } from "../../../../core/plugins/services/plugin-options.js";
import { pluginHandlers } from "../../../../core/plugins/handlers/plugin-handlers.js";
import { buildQueryRegistry } from "../../../../core/eventsourcing/definitions/command.js";
import { EventLog } from "../../../../core/eventsourcing/services/event-log.js";
import {
  event,
  buildEventRegistry,
} from "../../../../core/eventsourcing/definitions/event.js";
import { createLogGetState } from "../../../../core/eventsourcing/services/get-state.js";
import { projection } from "../../../../core/eventsourcing/definitions/projection.js";
import { Queries } from "../../../../core/eventsourcing/services/queries.js";
import {
  ReadPluginOptions,
  stelisQueries,
} from "../../../../core/system/commands/stelis-commands.js";
import { MemoryStore } from "../../../../testing/memory-store.js";
import { createStelisServer } from "../app.js";
import type { RunService } from "../../../../core/runs/services/run-service.js";

test("lookups read settings without appending events and keep provider failures off the wire", async () => {
  const Saved = event("demo.Saved", z.object({ token: z.string() }));
  const events = buildEventRegistry({ Saved });
  const log = new EventLog({ store: new MemoryStore(), registry: events });
  await log.append(Saved.create({ token: "secret-token" }), { origin: "test" });
  const getState = createLogGetState(log);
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
                reduce: (token, event) =>
                  Saved.is(event) ? event.payload.token : token,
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
    getState,
  );
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const server = createStelisServer({
    log,
    queries: new Queries({
      queries: buildQueryRegistry(stelisQueries),
      handlers: pluginHandlers(undefined, pluginOptions, warn),
      getState,
      warn,
    }),
    runService: {} as RunService,
    warn,
  });
  const port = await server.listen(0);
  const get = (plugin: string, source: string) =>
    fetch(
      `http://127.0.0.1:${port}/api/queries/${ReadPluginOptions.name}?${new URLSearchParams(
        {
          input: JSON.stringify({ plugin, source }),
        },
      )}`,
    );
  try {
    const response = await get("demo", "channels");
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      options: [{ value: "42", label: "#general" }],
    });
    expect(await (await get("demo", "toString")).json()).toMatchObject({
      error: {
        code: "query_rejected",
        message: "This field has no lookup provider.",
      },
    });
    expect((await get("missing", "channels")).status).toBe(422);
    const error = await get("demo", "broken");
    expect(error.status).toBe(422);
    expect(await error.text()).not.toContain("secret-token");
    expect(warnings.join(" ")).toContain("Request headers: secret-token");
    expect(await Array.fromAsync(log.read())).toHaveLength(1);
  } finally {
    await server.close();
  }
});
