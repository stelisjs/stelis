import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { PluginOptions } from "../services/plugin-options.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import { createLogGetState } from "../../eventsourcing/services/get-state.js";
import {
  buildEventRegistry,
  event,
} from "../../eventsourcing/definitions/event.js";
import { UnknownFieldOptions } from "../errors/plugin-errors.js";
import { MemoryStore } from "../../../testing/memory-store.js";

function options() {
  const Saved = event("demo.Saved", z.object({ value: z.string() }));
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ Saved }),
  });
  return new PluginOptions(
    [
      {
        name: "demo",
        events: { Saved },
        fieldOptions: {
          channels: async () => [{ value: "42", label: "#general" }],
        },
      },
    ],
    createLogGetState(log),
    { bots: async () => [{ value: "helper", label: "Helper" }] },
    { servers: async () => [{ value: "mail", label: "Mail" }] },
  );
}

test("serves built-in sources under the stelis plugin name next to plugin sources", async () => {
  const lookups = options();
  expect(await lookups.get("stelis", "bots")).toEqual({
    options: [{ value: "helper", label: "Helper" }],
  });
  expect(await lookups.get("demo", "channels")).toEqual({
    options: [{ value: "42", label: "#general" }],
  });
});

test("serves the app's own sources to a lookup that names no plugin", async () => {
  const lookups = options();
  expect(await lookups.get(undefined, "servers")).toEqual({
    options: [{ value: "mail", label: "Mail" }],
  });
  await expect(lookups.get("demo", "servers")).rejects.toBeInstanceOf(
    UnknownFieldOptions,
  );
});

test("refuses an unknown source", async () => {
  const lookups = options();
  await expect(lookups.get(undefined, "bots")).rejects.toBeInstanceOf(
    UnknownFieldOptions,
  );
  await expect(lookups.get("stelis", "channels")).rejects.toBeInstanceOf(
    UnknownFieldOptions,
  );
  await expect(lookups.get("demo", "bots")).rejects.toBeInstanceOf(
    UnknownFieldOptions,
  );
  await expect(lookups.get("missing", "bots")).rejects.toBeInstanceOf(
    UnknownFieldOptions,
  );
});
