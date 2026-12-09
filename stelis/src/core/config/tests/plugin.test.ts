import { cron } from "../../runs/definitions/cron.js";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { resolveConfig } from "../services/config.js";
import { ConfigError } from "../errors/config-errors.js";
import { definePlugin, type StelisPlugin } from "../definitions/plugin.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import { command } from "../../eventsourcing/definitions/command.js";
import {
  defineHandler,
  defineProcessManager,
  type HandlerDef,
} from "../../runs/definitions/reaction.js";
import { defineBot } from "../../bots/definitions/bot.js";
import { testGetState, testLog } from "../../../testing/index.js";
import { local } from "../definitions/api.js";
import { defineReadModel } from "../../../read-model/sqlite.js";

const shape = z.object({ value: z.string() });
function plugin(name = "demo") {
  const Happened = event(`${name}.Happened`, shape);
  const Act = command(`${name}.Act`, shape);
  const handler = defineHandler({
    trigger: Act,
    async handler({ payload }, { emit }) {
      await emit(Happened.create(payload));
    },
  });
  return definePlugin({
    name,
    events: { Happened },
    commands: { Act },
    handlers: [handler],
  });
}
const resolve = (plugins: StelisPlugin[], extra: object = {}) =>
  resolveConfig(
    {
      api: local({ db: "postgres://localhost/test" }),
      events: {},
      plugins,
      ...extra,
    },
    "test/config.ts",
  );

describe("plugins", () => {
  test("merges identical export keys from different plugins and preserves definitions and closures", async () => {
    const first = plugin("first");
    const second = plugin("second");
    const own = event("Happened", shape);
    const loaded = resolve([first, second], { events: { Happened: own } });
    expect([...loaded.events.keys()]).toEqual([
      "Happened",
      "first.Happened",
      "second.Happened",
    ]);
    expect(loaded.commands.get("first.Act")).toBe(first.commands.Act);
    expect(loaded.config.handlers[0]).toBe(first.handlers[0]);
    const log = testLog();
    const emitted: Parameters<typeof log>[0][] = [];
    await (loaded.config.handlers[0] as HandlerDef).handler(
      log(first.commands.Act.create({ value: "hello" })),
      {
        emit: async (pending) => {
          emitted.push(pending);
          return log(pending);
        },
        sendCommand: async () => {
          throw new Error("Unexpected command");
        },
        getState: testGetState([]),
        log: () => {},
        runs: { succeed: async () => {}, fail: async () => {} },
        kill: async () => {},
        signal: new AbortController().signal,
      },
    );
    expect(emitted).toEqual([
      { type: "first.Happened", payload: { value: "hello" } },
    ]);
    expect(first.events.Happened.is(log(emitted[0]))).toBe(true);
    expect(Object.keys(first.events)).toEqual(["Happened"]);
    expect(resolve([first]).config.handlers).toHaveLength(1);
  });

  test("merges every participant and validates tools against the combined registry", () => {
    const base = plugin();
    const Work = command("demo.Work", shape);
    const work = defineHandler({ trigger: Work, async handler() {} });
    const bot = defineBot({
      id: "demo.bot",
      name: "Demo",
      newSession: "true",
      mcpTools: [Work],
    });
    const scheduled = defineProcessManager({
      trigger: cron("* * * * *"),
      async handler() {},
    });
    const spec: StelisPlugin = {
      ...base,
      commands: { ...base.commands, Work },
      handlers: [...base.handlers, work],
      processManagers: { tick: scheduled },
      bots: [bot],
      dynamicBotTemplates: [
        {
          name: "demo.template",
          configurable: {},
          newSession: "true",
          mcpTools: [base.commands.Act],
        },
      ],
      mcp: { tools: [Work, base.commands.Act] },
      ui: [{ port: 5000, entrypoint: "/plugin/ui.html" }],
      seedData: [base.events.Happened.create({ value: "seed" })],
    };
    const hostBot = defineBot({
      id: "host",
      name: "Host",
      newSession: "true",
      mcpTools: [base.commands.Act],
    });
    const loaded = resolve([spec], {
      bots: [hostBot],
      api: local({ db: "postgres://localhost/test", port: 4321 }),
    });
    expect(loaded.config.processManagers).toEqual({ "demo.tick": scheduled });
    expect(loaded.config.handlers).toEqual([...base.handlers, work]);
    expect(loaded.config.bots).toEqual([hostBot, bot]);
    expect(loaded.config.dynamicBotTemplates[0].name).toBe("demo.template");
    expect(loaded.config.mcp.tools).toEqual([Work, base.commands.Act]);
    expect(loaded.config.ui).toEqual(spec.ui);
    expect(loaded.config.seedData).toEqual(spec.seedData);
    expect(loaded.config.api).toMatchObject({ port: 4321 });
  });

  test("appends a plugin's cached projections to the host's", () => {
    const own = plugin("own");
    const hostCount = projection([own.events.Happened], {
      initial: () => 0,
      reduce: (total) => total + 1,
    });
    const pluginCount = projection([own.events.Happened], {
      initial: () => 0,
      reduce: (total) => total + 1,
    });
    const loaded = resolve([{ ...own, cacheProjections: [pluginCount] }], {
      cacheProjections: [hostCount],
    });
    expect(loaded.config.cacheProjections).toEqual([hostCount, pluginCount]);
  });

  test("a plugin's read models join the host's under the plugin's name, a nested plugin's under its own", () => {
    const child = plugin("child");
    const parent = plugin("parent");
    const readModelOf = (spec: ReturnType<typeof plugin>, file: string) =>
      defineReadModel({
        file,
        events: [spec.events.Happened],
        schema: "create table happened (value text)",
        apply: () => {},
      });
    const totals = readModelOf(parent, "data/totals.db");
    const values = readModelOf(child, "data/values.db");
    const counts = readModelOf(parent, "data/counts.db");

    const { config } = resolve(
      [
        {
          ...parent,
          readModels: { counts },
          plugins: [{ ...child, readModels: { values } }],
        },
      ],
      { readModels: { totals } },
    );

    expect(config.readModels).toEqual({
      totals,
      "child.values": values,
      "parent.counts": counts,
    });
  });

  test("rejects a plugin read model whose key the host already has, and an entry that is not a read model", () => {
    const spec = plugin();
    const orders = defineReadModel({
      file: "data/orders.db",
      events: [spec.events.Happened],
      schema: "create table orders (value text)",
      apply: () => {},
    });
    expect(() =>
      resolve([{ ...spec, readModels: { orders } }], {
        readModels: { "demo.orders": orders },
      }),
    ).toThrow('Plugin "demo" duplicates readModels entry "demo.orders".');
    expect(() =>
      resolve([
        { ...spec, readModels: { orders: {} } } as unknown as StelisPlugin,
      ]),
    ).toThrow(/"readModels".*must be a read model from `defineReadModel`/s);
  });

  test("loads nested plugins before their parent", () => {
    const loaded = resolve([
      { ...plugin("parent"), plugins: [plugin("child")] },
    ]);
    expect([...loaded.events.keys()]).toEqual([
      "child.Happened",
      "parent.Happened",
    ]);
  });

  test("detects cycles and repeated plugin names", () => {
    const cyclic: StelisPlugin = { name: "cycle", events: {}, plugins: [] };
    cyclic.plugins!.push(cyclic);
    expect(() => resolve([cyclic])).toThrow(/Circular plugin/);
    expect(() => resolve([plugin(), plugin()])).toThrow(
      /Plugin "demo" is declared twice/,
    );
    expect(() =>
      resolve([{ ...plugin("parent"), plugins: [plugin()] }, plugin()]),
    ).toThrow(/declared twice/);
  });

  test.each(["", "stelis", "a.b", "bad name", "../escape"])(
    "rejects plugin name %j",
    (name) => {
      expect(() => resolve([{ name, events: {} }])).toThrow(/Plugin name/);
    },
  );

  test.each(["Event", "other.Event", "demo."])(
    "rejects unqualified or foreign event name %s",
    (name) => {
      expect(() =>
        resolve([{ name: "demo", events: { Event: event(name, shape) } }]),
      ).toThrow(/must use the "demo\." namespace/);
    },
  );

  test("validates command namespaces even without definePlugin", () => {
    expect(() =>
      resolve([
        { name: "demo", events: {}, commands: { Act: command("Act", shape) } },
      ]),
    ).toThrow(/must use the "demo\." namespace/);
  });

  test.each([
    null,
    "./plugin",
    {},
    { name: "demo", events: {}, api: local({ db: "ignored" }) },
    { name: "demo", events: {}, port: 42 },
    { name: "demo", events: {}, emitFromUi: true },
  ])("rejects malformed plugin %j", (input) => {
    expect(() => resolve([input as StelisPlugin])).toThrow(ConfigError);
  });

  test("rejects duplicate names instead of overwriting host definitions", () => {
    const spec = plugin();
    expect(() =>
      resolve([spec], { events: { alias: event("demo.Happened", shape) } }),
    ).toThrow(/Duplicate event name/);
    expect(() =>
      resolve([spec], { commands: { alias: command("demo.Act", shape) } }),
    ).toThrow(/Duplicate command name/);
    expect(() =>
      resolve([spec], { events: { alias: event("demo.Act", shape) } }),
    ).toThrow(/shares its name with an event/);
    expect(() =>
      resolve([spec], { events: { "demo.Happened": event("Own", shape) } }),
    ).toThrow(/duplicates events entry/);
  });

  test("validates missing and duplicate handlers after composition", () => {
    const spec = plugin();
    expect(() => resolve([{ ...spec, handlers: [] }])).toThrow(
      /has no handler/,
    );
    expect(() => resolve([spec], { handlers: spec.handlers })).toThrow(
      /has two handlers/,
    );
    expect(
      resolve([{ ...spec, handlers: [] }], { handlers: spec.handlers }).commands
        .size,
    ).toBe(1);
  });

  test("rejects an unknown plugin key, naming the key", () => {
    expect(() =>
      resolve([{ ...plugin(), handlrs: [] } as StelisPlugin]),
    ).toThrow(/Invalid "plugins" in config at "test\/config\.ts":.*"handlrs"/s);
  });

  test("rejects conflicting process manager keys and bot IDs", () => {
    const spec = plugin();
    const flow = defineProcessManager({
      trigger: spec.events.Happened,
      async handler() {},
    });
    expect(() =>
      resolve([{ ...spec, processManagers: { flow } }], {
        processManagers: { "demo.flow": flow },
      }),
    ).toThrow('Plugin "demo" duplicates processManagers entry "demo.flow".');
    const bot = defineBot({ id: "bot", name: "Bot", newSession: "true" });
    expect(() => resolve([{ ...spec, bots: [bot] }], { bots: [bot] })).toThrow(
      /Bot "bot".*defined twice/,
    );
  });
});
