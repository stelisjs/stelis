import { cron } from "../../runs/cron.js";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import { resolveConfig, ConfigError } from "../config.js";
import { definePlugin, type StelisPlugin } from "../plugin.js";
import { event } from "../../events/event.js";
import { command } from "../../events/command.js";
import { defineHandler, defineProcessManager, type HandlerDef } from "../../runs/reaction.js";
import { defineBot } from "../../bots/bot.js";
import { testGetState, testLog } from "../../../testing/index.js";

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
  return definePlugin({ name, events: { Happened }, commands: { Act }, handlers: [handler] });
}
const resolve = (plugins: StelisPlugin[], extra: object = {}) =>
  resolveConfig(
    { db: "postgres://localhost/test", events: {}, plugins, ...extra },
    "test/config.ts",
  );

describe("plugins", () => {
  test("merges identical export keys from different plugins and preserves definitions and closures", async () => {
    const first = plugin("first");
    const second = plugin("second");
    const own = event("Happened", shape);
    const loaded = resolve([first, second], { events: { Happened: own } });
    expect([...loaded.events.keys()]).toEqual(["Happened", "first.Happened", "second.Happened"]);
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
        execute: async () => {
          throw new Error("Unexpected step");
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
    expect(emitted).toEqual([{ type: "first.Happened", payload: { value: "hello" } }]);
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
      triggerTemplates: [
        {
          name: "demo.happened",
          title: "Something happened",
          trigger: {
            on: { kind: "event", type: "demo.Happened", where: { value: "" } },
            dispatch: {
              type: "stelis.SendChatMessage",
              payload: { bot: "", content: "{{payload.value}}" },
            },
          },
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
    const loaded = resolve([spec], { bots: [hostBot], port: 4321 });
    expect(loaded.config.processManagers).toEqual({ "demo.tick": scheduled });
    expect(loaded.config.handlers).toEqual([...base.handlers, work]);
    expect(loaded.config.bots).toEqual([hostBot, bot]);
    expect(loaded.config.dynamicBotTemplates[0].name).toBe("demo.template");
    expect(loaded.config.triggerTemplates).toEqual(spec.triggerTemplates);
    expect(loaded.config.mcp.tools).toEqual([Work, base.commands.Act]);
    expect(loaded.config.ui).toEqual(spec.ui);
    expect(loaded.config.seedData).toEqual(spec.seedData);
    expect(loaded.config.port).toBe(4321);
  });

  test("trigger templates need unique names and registered types of their kind", () => {
    const template = (name: string, kind: "event" | "command", type: string) => ({
      name,
      title: name,
      trigger: {
        on: { kind, type },
        dispatch: { type: "demo.Act", payload: { value: "{{payload}}" } },
      },
    });
    const ok = resolve([plugin()], {
      triggerTemplates: [
        template("act", "command", "demo.Act"),
        template("failed", "event", "stelis.RunFailed"),
      ],
    });
    expect(ok.config.triggerTemplates.map((entry) => entry.name)).toEqual(["act", "failed"]);
    expect(() =>
      resolve([plugin()], {
        triggerTemplates: [
          template("a", "event", "demo.Happened"),
          template("a", "event", "demo.Happened"),
        ],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      resolve([plugin()], { triggerTemplates: [template("a", "event", "demo.Act")] }),
    ).toThrow(/names unknown event "demo.Act"/);
    expect(() =>
      resolve([plugin()], { triggerTemplates: [template("a", "command", "demo.Missing")] }),
    ).toThrow(/names unknown command "demo.Missing"/);
    const dispatching = (type: string, payload: Record<string, unknown> = {}) => ({
      name: "a",
      title: "a",
      trigger: {
        on: { kind: "event" as const, type: "stelis.ChatMessageSent", where: { bot: "" } },
        dispatch: { type, payload },
      },
    });
    expect(
      resolve([plugin()], {
        triggerTemplates: [dispatching("stelis.SendChatMessage", { bot: "", content: "x" })],
      }).config.triggerTemplates,
    ).toHaveLength(1);
    expect(() => resolve([plugin()], { triggerTemplates: [dispatching("demo.Nope")] })).toThrow(
      /dispatches unknown command "demo.Nope"/,
    );
    expect(() =>
      resolve([plugin()], {
        triggerTemplates: [
          {
            name: "a",
            title: "a",
            trigger: {
              on: { kind: "event", type: "" },
              dispatch: { type: "demo.Act", payload: {} },
            },
          },
        ],
      }),
    ).toThrow(ConfigError);
    expect(() =>
      resolve([plugin()], {
        triggerTemplates: [
          { name: "a", title: "a", trigger: { on: { kind: "event", type: "demo.Happened" } } },
        ],
      }),
    ).toThrow(ConfigError);
  });

  test("loads nested plugins before their parent", () => {
    const loaded = resolve([{ ...plugin("parent"), plugins: [plugin("child")] }]);
    expect([...loaded.events.keys()]).toEqual(["child.Happened", "parent.Happened"]);
  });

  test("detects cycles and repeated plugin names", () => {
    const cyclic: StelisPlugin = { name: "cycle", events: {}, plugins: [] };
    cyclic.plugins!.push(cyclic);
    expect(() => resolve([cyclic])).toThrow(/Circular plugin/);
    expect(() => resolve([plugin(), plugin()])).toThrow(/Plugin "demo" is declared twice/);
    expect(() => resolve([{ ...plugin("parent"), plugins: [plugin()] }, plugin()])).toThrow(
      /declared twice/,
    );
  });

  test.each(["", "stelis", "a.b", "bad name", "../escape"])("rejects plugin name %j", (name) => {
    expect(() => resolve([{ name, events: {} }])).toThrow(/Plugin name/);
  });

  test.each(["Event", "other.Event", "demo."])(
    "rejects unqualified or foreign event name %s",
    (name) => {
      expect(() => resolve([{ name: "demo", events: { Event: event(name, shape) } }])).toThrow(
        /must use the "demo\." namespace/,
      );
    },
  );

  test("validates command namespaces even without definePlugin", () => {
    expect(() =>
      resolve([{ name: "demo", events: {}, commands: { Act: command("Act", shape) } }]),
    ).toThrow(/must use the "demo\." namespace/);
  });

  test.each([
    null,
    "./plugin",
    {},
    { name: "demo", events: {}, db: "ignored" },
    { name: "demo", events: {}, port: 42 },
    { name: "demo", events: {}, emitFromUi: true },
    { name: "demo", events: {}, secretManager: {} },
  ])("rejects malformed plugin %j", (input) => {
    expect(() => resolve([input as StelisPlugin])).toThrow(ConfigError);
  });

  test("secretManager entries need a get, and a set only if given", () => {
    const token = { get: async () => "secret" };
    expect(resolve([], { secretManager: { token } }).config.secretManager).toEqual({ token });
    expect(resolve([]).config.secretManager).toEqual({});
    for (const entry of [async () => "secret", { ...token, set: "no" }]) {
      expect(() => resolve([], { secretManager: { token: entry } })).toThrow(
        /secretManager\.token: each entry in "secretManager" needs a `get` function/,
      );
    }
  });

  test("rejects duplicate names instead of overwriting host definitions", () => {
    const spec = plugin();
    expect(() => resolve([spec], { events: { alias: event("demo.Happened", shape) } })).toThrow(
      /Duplicate event name/,
    );
    expect(() => resolve([spec], { commands: { alias: command("demo.Act", shape) } })).toThrow(
      /Duplicate command name/,
    );
    expect(() => resolve([spec], { events: { alias: event("demo.Act", shape) } })).toThrow(
      /shares its name with an event/,
    );
    expect(() => resolve([spec], { events: { "demo.Happened": event("Own", shape) } })).toThrow(
      /duplicates events entry/,
    );
  });

  test("validates missing and duplicate handlers after composition", () => {
    const spec = plugin();
    expect(() => resolve([{ ...spec, handlers: [] }])).toThrow(/has no handler/);
    expect(() => resolve([spec], { handlers: spec.handlers })).toThrow(/has two handlers/);
    expect(resolve([{ ...spec, handlers: [] }], { handlers: spec.handlers }).commands.size).toBe(1);
  });

  test("rejects a plugin still declaring the removed `tasks` key", () => {
    expect(() => definePlugin({ ...plugin(), tasks: {} } as StelisPlugin)).toThrow(
      /Plugin "demo" declares "tasks".*`execute` with a `result`/s,
    );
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
