import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { definePlugin } from "../../config/definitions/plugin.js";
import { PluginSettings } from "../services/plugin-settings.js";
import { resolveConfig } from "../../config/services/config.js";
import { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  buildEventRegistry,
  event,
} from "../../eventsourcing/definitions/event.js";
import { command, query } from "../../eventsourcing/definitions/command.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { local } from "../../config/definitions/api.js";

function fixture() {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({
      token: z.string().trim().min(1),
      count: z.number().int().min(1).default(3),
      enabled: z.boolean().default(true),
      mode: z.enum(["one", "two"]).default("one"),
      nested: z.object({ suffix: z.string() }).optional(),
    }),
  );
  const child = definePlugin({
    name: "demo",
    description: "Send and receive messages",
    icon: "https://example.com/demo.svg",
    setupGuide: { title: "How to get a token?", steps: ["Copy the token."] },
    events: { SettingsChanged },
    userSettings: SettingsChanged,
  });
  const loaded = resolveConfig(
    {
      api: local({ db: "unused" }),
      events: {},
      plugins: [definePlugin({ name: "parent", events: {}, plugins: [child] })],
    },
    "config.ts",
  );
  const store = new MemoryStore();
  const log = new EventLog({ store, registry: loaded.events });
  return {
    SettingsChanged,
    plugins: loaded.config.plugins,
    store,
    log,
    settings: new PluginSettings(loaded.config.plugins, log),
  };
}

test("uses the declared event schema and restores settings from committed events", async () => {
  const { SettingsChanged, plugins, store, log, settings } = fixture();
  expect((await settings.list()).map((plugin) => plugin.name)).toEqual([
    "demo",
    "parent",
  ]);
  expect(await settings.get("demo")).toMatchObject({
    description: "Send and receive messages",
    icon: "https://example.com/demo.svg",
    setupGuide: { title: "How to get a token?", steps: ["Copy the token."] },
    configured: false,
    values: {},
  });
  const result = await settings.save("demo", {
    values: {
      token: " token ",
      count: 7,
      enabled: false,
      nested: { suffix: "!" },
    },
  });
  expect(result).toMatchObject({
    values: {
      token: "token",
      count: 7,
      enabled: false,
      mode: "one",
      nested: { suffix: "!" },
    },
    configured: true,
  });
  expect(store.committed).toHaveLength(1);
  expect(await log.readLast(SettingsChanged.name)).toMatchObject({
    type: SettingsChanged.name,
    origin: "ui:plugin-settings",
    payload: {
      token: "token",
      count: 7,
      enabled: false,
      mode: "one",
      nested: { suffix: "!" },
    },
  });
  const restarted = new PluginSettings(
    plugins,
    new EventLog({ store, registry: buildEventRegistry({ SettingsChanged }) }),
  );
  expect(await restarted.get("demo")).toEqual(result);
});

test("rejects invalid saves without appending, and preserves settings history", async () => {
  const { settings, store } = fixture();
  await settings.save("demo", { values: { token: "first", count: 2 } });
  await expect(
    settings.save("demo", { values: { token: "", count: -1 } }),
  ).rejects.toThrow("Check the highlighted settings");
  await expect(settings.save("demo", { values: { count: 4 } })).rejects.toThrow(
    "Check the highlighted settings",
  );
  expect(store.committed).toHaveLength(1);
  await settings.save("demo", { values: { token: "replacement", count: 5 } });
  expect(store.committed.map((row) => row.payload)).toMatchObject([
    { token: "first", count: 2 },
    { token: "replacement", count: 5 },
  ]);
  await expect(settings.save("missing", { values: {} })).rejects.toThrow(
    'Unknown plugin "missing"',
  );
  await expect(settings.save("parent", { values: {} })).rejects.toThrow(
    "no settings",
  );
});

test("reads settings appended by other participants and saves concurrent changes in order", async () => {
  const { settings, log, SettingsChanged } = fixture();
  await log.append(SettingsChanged.create({ token: "external", count: 9 }), {
    origin: "test",
  });
  expect(await settings.get("demo")).toMatchObject({
    values: { token: "external", count: 9 },
  });
  await Promise.all([
    settings.save("demo", { values: { token: "rotated", count: 10 } }),
    settings.save("demo", { values: { token: "again", count: 11 } }),
  ]);
  expect((await log.readLast(SettingsChanged.name))?.payload).toMatchObject({
    token: "again",
    count: 11,
  });
});

test("leaves removed fields out of settings responses", async () => {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({ nested: z.object({ token: z.string() }), oldToken: z.string() }),
  );
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ SettingsChanged }),
  });
  const plugin = definePlugin({
    name: "demo",
    events: { SettingsChanged },
    userSettings: SettingsChanged,
  });
  await new PluginSettings([plugin], log).save("demo", {
    values: { nested: { token: "nested" }, oldToken: "old" },
  });
  const updated = event(
    SettingsChanged.name,
    SettingsChanged.schema.omit({ oldToken: true }),
  );
  const current = new PluginSettings(
    [
      {
        ...plugin,
        events: { SettingsChanged: updated },
        userSettings: updated,
      },
    ],
    log,
  );
  expect((await current.get("demo")).values).toEqual({
    nested: { token: "nested" },
  });
});

test("stores validated output without composing transforms and defaults twice", async () => {
  const SettingsChanged = event(
    "constructor.SettingsChanged",
    z.object({ value: z.string().transform((value) => `${value}!`) }),
  );
  const plugin = definePlugin({
    name: "constructor",
    events: { SettingsChanged },
    userSettings: SettingsChanged,
  });
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(plugin.events),
  });
  const settings = new PluginSettings([plugin], log);
  expect((await settings.get("constructor")).configured).toBe(false);
  await settings.save("constructor", { values: { value: "hello" } });
  expect((await log.readLast(SettingsChanged.name))?.payload).toEqual({
    value: "hello!",
  });
  expect(
    (await new PluginSettings([plugin], log).get("constructor")).values,
  ).toEqual({
    value: "hello!",
  });
});

test("requires a registered plugin event with an object schema", () => {
  const schema = z.object({ token: z.string() });
  const SettingsChanged = event("demo.SettingsChanged", schema);
  for (const settings of [
    schema,
    command("demo.Configure", schema),
    event("demo.SettingsChanged", z.string()),
  ]) {
    expect(() =>
      resolveConfig(
        {
          api: local({ db: "unused" }),
          events: {},
          plugins: [{ name: "demo", events: {}, userSettings: settings }],
        },
        "config.ts",
      ),
    ).toThrow("userSettings must be an event with a Zod object schema");
  }
  expect(() =>
    definePlugin({ name: "demo", events: {}, userSettings: SettingsChanged }),
  ).toThrow("userSettings event must be registered");
  const foreign = event("other.SettingsChanged", schema);
  expect(() =>
    definePlugin({ name: "demo", events: { foreign }, userSettings: foreign }),
  ).toThrow('must use the "demo." namespace');
});

test("lists the names of each plugin's tools", async () => {
  const SaveEntries = command("catalogue.SaveEntries", z.object({}));
  const Query = query("catalogue.Query", z.object({}));
  const plugins = [
    definePlugin({
      name: "catalogue",
      events: {},
      commands: { SaveEntries },
      mcp: { tools: [SaveEntries, Query] },
    }),
    definePlugin({ name: "quiet", events: {} }),
  ];
  const settings = new PluginSettings(
    plugins,
    new EventLog({ store: new MemoryStore(), registry: new Map() }),
  );
  expect(
    (await settings.list()).map(({ name, tools }) => ({ name, tools })),
  ).toEqual([
    { name: "catalogue", tools: ["catalogue.SaveEntries", "catalogue.Query"] },
    { name: "quiet", tools: [] },
  ]);
});
