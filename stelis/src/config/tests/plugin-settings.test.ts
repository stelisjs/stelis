import { expect, test, vi } from "vitest";
import { z } from "zod";
import { definePlugin } from "../plugin.js";
import { PluginSettings } from "../plugin-settings.js";
import { resolveConfig } from "../config.js";
import { EventLog } from "../../event-store/event-log.js";
import { buildEventRegistry, event } from "../../event-store/event.js";
import { command } from "../../event-store/command.js";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import type { SecretManager } from "../../event-store/secret-ref.js";
import { secret } from "../../event-store/secret.js";

function fixture(
  secrets?: SecretManager,
  token = z.string().trim().min(1).meta({ writeOnly: true, title: "Bot token" }),
) {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({
      token,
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
    events: { SettingsChanged },
    userSettings: SettingsChanged,
  });
  const loaded = resolveConfig(
    {
      db: "unused",
      events: {},
      plugins: [definePlugin({ name: "parent", events: {}, plugins: [child] })],
    },
    "config.ts",
  );
  const store = new MemoryStore();
  const log = new EventLog({ store, registry: loaded.events, secrets });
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
  expect((await settings.list()).map((plugin) => plugin.name)).toEqual(["demo", "parent"]);
  expect(await settings.get("demo")).toMatchObject({
    description: "Send and receive messages",
    icon: "https://example.com/demo.svg",
    configured: false,
    values: {},
  });
  const result = await settings.save("demo", {
    values: { token: " secret ", count: 7, enabled: false, nested: { suffix: "!" } },
  });
  expect(result).toMatchObject({
    values: { count: 7, enabled: false, mode: "one" },
    savedSecrets: { token: expect.any(String) },
    configured: true,
  });
  expect(JSON.stringify(result)).not.toContain('"secret"');
  expect(store.committed).toHaveLength(1);
  expect(await log.readLast(SettingsChanged.name)).toMatchObject({
    type: SettingsChanged.name,
    origin: "ui:plugin-settings",
    payload: { token: "secret", count: 7, enabled: false, mode: "one", nested: { suffix: "!" } },
  });
  const restarted = new PluginSettings(
    plugins,
    new EventLog({ store, registry: buildEventRegistry({ SettingsChanged }) }),
  );
  expect(await restarted.get("demo")).toEqual(result);
});

test("keeps omitted secrets, rejects invalid saves without appending, and preserves settings history", async () => {
  const { settings, store, log, SettingsChanged } = fixture();
  await settings.save("demo", { values: { token: "first", count: 2 } });
  await expect(settings.save("demo", { values: { token: "", count: -1 } })).rejects.toThrow(
    "Check the highlighted settings",
  );
  expect(store.committed).toHaveLength(1);
  await settings.save("demo", { values: { count: 4 } });
  expect((await log.readLast(SettingsChanged.name))?.payload).toMatchObject({
    token: "first",
    count: 4,
  });
  await settings.save("demo", { values: { token: "replacement", count: 5 } });
  expect(store.committed.map((row) => row.payload)).toMatchObject([
    { token: "first", count: 2 },
    { token: "first", count: 4 },
    { token: "replacement", count: 5 },
  ]);
  await expect(settings.save("missing", { values: {} })).rejects.toThrow(
    'Unknown plugin "missing"',
  );
  await expect(settings.save("parent", { values: {} })).rejects.toThrow("no settings");
});

test("reads settings appended by other participants and retains a concurrent token replacement", async () => {
  const { settings, log, SettingsChanged } = fixture();
  await log.append(SettingsChanged.create({ token: "external", count: 9 }), { origin: "test" });
  expect(await settings.get("demo")).toMatchObject({
    values: { count: 9 },
    savedSecrets: { token: expect.any(String) },
  });
  await Promise.all([
    settings.save("demo", { values: { token: "rotated", count: 10 } }),
    settings.save("demo", { values: { count: 11 } }),
  ]);
  expect((await log.readLast(SettingsChanged.name))?.payload).toMatchObject({
    token: "rotated",
    count: 11,
  });
});

test("redacts nested secrets, schema defaults and examples, and removed fields from settings responses", async () => {
  const SettingsChanged = event(
    "demo.SettingsChanged",
    z.object({
      nested: z.object({
        token: z
          .string()
          .default("schema-secret")
          .meta({ format: "password", examples: ["example-secret"] }),
      }),
      oldToken: z.string(),
    }),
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
    values: { nested: { token: "nested-secret" }, oldToken: "old-secret" },
  });
  const updated = event(SettingsChanged.name, SettingsChanged.schema.omit({ oldToken: true }));
  const current = new PluginSettings(
    [{ ...plugin, events: { SettingsChanged: updated }, userSettings: updated }],
    log,
  );
  const view = await current.get("demo");
  expect(Object.keys(view.savedSecrets)).toEqual(["nested"]);
  expect(view.values).toEqual({});
  expect(JSON.stringify(view)).not.toMatch(/schema-secret|example-secret|nested-secret|old-secret/);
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
  expect((await log.readLast(SettingsChanged.name))?.payload).toEqual({ value: "hello!" });
  expect((await new PluginSettings([plugin], log).get("constructor")).values).toEqual({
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
          db: "unused",
          events: {},
          plugins: [{ name: "demo", events: {}, userSettings: settings }],
        },
        "config.ts",
      ),
    ).toThrow("userSettings must be an event with a Zod object schema");
  }
  expect(() => definePlugin({ name: "demo", events: {}, userSettings: SettingsChanged })).toThrow(
    "userSettings event must be registered",
  );
  const foreign = event("other.SettingsChanged", schema);
  expect(() => definePlugin({ name: "demo", events: { foreign }, userSettings: foreign })).toThrow(
    'must use the "demo." namespace',
  );
});

test("keeps a stored secret reference when the secret field is left blank", async () => {
  const { store, log, settings } = fixture(
    { "demo.token": { get: async () => "resolved" } },
    secret("demo.token").trim().min(1),
  );
  const ref = { secretRef: "demo.token", version: 2 };
  await log.append(
    { type: "demo.SettingsChanged", payload: { token: ref } },
    { origin: "seedData" },
  );

  expect(await settings.get("demo")).toMatchObject({
    values: {},
    savedSecrets: { token: expect.any(String) },
  });
  await settings.save("demo", { values: { count: 7 } });

  expect(store.committed.at(-1)!.payload).toEqual({
    token: ref,
    count: 7,
    enabled: true,
    mode: "one",
  });
});

test("refuses a saved setting naming a stored secret", async () => {
  const { store, settings } = fixture(
    { "demo.token": { get: async () => "older" } },
    secret("demo.token").trim().min(1),
  );

  await expect(
    settings.save("demo", { values: { token: { secretRef: "demo.token", version: 1 } } }),
  ).rejects.toMatchObject({ status: 400, code: "secret_ref_refused" });
  expect(store.committed).toEqual([]);
});

test("stores a secret field through the host's setter and logs only the reference", async () => {
  const set = vi.fn(async () => ({ version: 4 }));
  const { store, settings } = fixture(
    { "demo.token": { get: async () => "unused", set } },
    secret("demo.token").trim().min(1),
  );

  await settings.save("demo", { values: { token: " typed-secret " } });

  expect(set).toHaveBeenCalledWith("typed-secret");
  expect(store.committed.at(-1)!.payload).toMatchObject({
    token: { secretRef: "demo.token", version: 4 },
  });
  expect(JSON.stringify(store.committed)).not.toContain("typed-secret");
  expect(await settings.get("demo")).toMatchObject({ savedSecrets: { token: expect.any(String) } });
});

test("dates a saved secret from the event that last changed it", async () => {
  const { settings } = fixture();
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(new Date("2026-10-01T09:00:00Z"));
    await settings.save("demo", { values: { token: "first" } });
    vi.setSystemTime(new Date("2026-10-02T09:00:00Z"));
    await settings.save("demo", { values: { count: 4 } });
    expect((await settings.get("demo")).savedSecrets).toEqual({
      token: "2026-10-01T09:00:00.000Z",
    });
    vi.setSystemTime(new Date("2026-10-03T09:00:00Z"));
    await settings.save("demo", { values: { token: "second" } });
    expect((await settings.get("demo")).savedSecrets).toEqual({
      token: "2026-10-03T09:00:00.000Z",
    });
  } finally {
    vi.useRealTimers();
  }
});
