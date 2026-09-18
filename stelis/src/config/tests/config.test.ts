import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { event } from "../../event-store/event.js";
import { task } from "../../tasks/task.js";
import { ConfigError, DEFAULT_PORT, loadConfig } from "../../index.js";
import { subscriptionsForConnector } from "../config.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fixture = (name: string) => resolve(fixtures, name);

describe("loadConfig", () => {
  test("loads and validates a valid config on Node 24", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()].sort()).toEqual(["OrderPlaced", "OrderShipped"]);
  });

  test("loads a plain config.js", async () => {
    const loaded = await loadConfig(fixture("valid-js"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()]).toEqual(["OrderPlaced"]);
  });

  test("defaults missing tasks and workflows", async () => {
    const loaded = await loadConfig(fixture("defaults"));

    expect(loaded.config.seedData).toEqual([]);
    expect(loaded.config.tasks).toEqual({});
    expect(loaded.config.workflows).toEqual([]);
    expect(loaded.config.connectors).toEqual([]);
    expect(loaded.config.dynamicBotTemplates).toEqual([]);
    expect(loaded.config.mcp).toEqual({ tools: [] });
    expect(loaded.config.crons).toEqual({});
    expect(loaded.config.port).toBe(DEFAULT_PORT);
  });

  test("rejects initial events that are not a list", async () => {
    await expect(loadConfig(fixture("invalid-seed-data"))).rejects.toThrow(
      '"seedData" must be a list of events',
    );
  });

  test("registers a connector trigger once without resolving credentials", async () => {
    const loaded = await loadConfig(fixture("connector-valid"));
    const fixtureModule = await import("../../../test/fixtures/connector-valid/config.ts");

    expect([...loaded.events.keys()]).toEqual([fixtureModule.messages.name]);
    expect(loaded.config.connectors).toEqual([fixtureModule.discord]);
    expect(fixtureModule.tokenCalls).toBe(0);
  });

  test("rejects a connector trigger whose connection is not registered", async () => {
    await expect(loadConfig(fixture("connector-missing"))).rejects.toThrow(
      /uses connector "team".*not in `connectors`/,
    );
  });

  test("rejects duplicate connector IDs", async () => {
    await expect(loadConfig(fixture("connector-duplicate"))).rejects.toThrow(
      /Connector ID "team".*defined twice/,
    );
  });

  test("rejects conflicting definitions under one subscription ID", async () => {
    await expect(loadConfig(fixture("connector-conflict"))).rejects.toThrow(
      /Subscription "requests".*conflicting definitions/,
    );
  });

  test("loads bots, registering their connections as connector subscriptions", async () => {
    const loaded = await loadConfig(fixture("bot-valid"));
    const fixtureModule = await import("../../../test/fixtures/bot-valid/config.ts");

    expect(loaded.config.bots).toEqual([fixtureModule.helper]);
    expect(loaded.events.get(fixtureModule.inbox.name)).toBe(fixtureModule.inbox);
    expect(subscriptionsForConnector(loaded.config, fixtureModule.discord)).toEqual([
      fixtureModule.inbox,
    ]);
  });

  test("loads dynamic bot helpers and inline templates with empty tool defaults", async () => {
    const { config } = await loadConfig(fixture("dynamic-bot-valid"));
    expect(config.dynamicBotTemplates.map((template) => template.name)).toEqual([
      "claude",
      "codex",
    ]);
    expect(config.dynamicBotTemplates[1]!.mcpTools).toEqual([]);
    expect(config.bots).toEqual([]);
  });

  test.each([
    ["dynamic-bot-duplicate", /claude.*defined twice/],
    ["dynamic-bot-invalid-schema", /configurable must be a map of Zod schemas/],
    ["dynamic-bot-tool-undeclared", /tool "Read", which is not in `commands`/],
  ])("rejects invalid dynamic bot templates: %s", async (name, message) => {
    await expect(loadConfig(fixture(name))).rejects.toThrow(message);
  });

  test("loads a bot with a registered command tool handled without a workflow", async () => {
    const loaded = await loadConfig(fixture("bot-command-valid"));
    expect(loaded.config.bots[0]!.mcpTools[0]).toBe(loaded.commands.get("Read"));
    expect(loaded.config.workflows).toEqual([]);
    expect(loaded.config.mcp.tools).toEqual([loaded.commands.get("Read")]);
  });

  test.each([
    ["mcp-undeclared", /MCP tool "Read" must be registered in commands/],
    ["mcp-duplicate", /MCP tool name "Read" is declared twice/],
    ["mcp-bot-missing", /Bot "reader" tool "Read" must be listed in mcp.tools/],
  ])("rejects invalid project MCP config: %s", async (name, message) => {
    await expect(loadConfig(fixture(name))).rejects.toThrow(message);
  });

  test("rejects an unregistered command tool", async () => {
    await expect(loadConfig(fixture("bot-command-undeclared"))).rejects.toThrow(
      /tool "Read", which is not in `commands`/,
    );
  });

  test("rejects ambiguous names between command and workflow tools", async () => {
    await expect(loadConfig(fixture("bot-tool-name-collision"))).rejects.toThrow(
      /tool name "Read" twice/,
    );
  });

  test("rejects two bots sharing an ID", async () => {
    await expect(loadConfig(fixture("bot-duplicate"))).rejects.toThrow(
      /Bot "helper".*defined twice/,
    );
  });

  test("rejects a bot tool whose workflow is triggered by an event", async () => {
    await expect(loadConfig(fixture("bot-tool-event-trigger"))).rejects.toThrow(
      /tool "onTick", whose trigger "Ticked" is an event/,
    );
  });

  test("rejects a bot tool that is not in `workflows`", async () => {
    await expect(loadConfig(fixture("bot-tool-undeclared"))).rejects.toThrow(
      /tool "rebaseFlow", which is not in `workflows`/,
    );
  });

  test("rejects a bot connection whose connector is not declared", async () => {
    await expect(loadConfig(fixture("bot-connection-missing"))).rejects.toThrow(
      /Bot "helper".*uses connector "team".*not in `connectors`/,
    );
  });

  test("allows display names shared with other bots and task types", async () => {
    const { config } = await loadConfig(fixture("bot-name-collision"));
    expect(config.bots.map((bot) => bot.id)).toEqual(["first", "second"]);
    expect(config.bots.map((bot) => bot.name)).toEqual(["helper", "helper"]);
  });

  test("rejects a config still declaring the removed `pipelines` key", async () => {
    await expect(loadConfig(fixture("removed-pipelines-key"))).rejects.toThrow(
      /declares "pipelines".*`workflows`.*`handlers`/s,
    );
  });

  test("rejects a config still declaring the removed `sessionConfig` key", async () => {
    await expect(loadConfig(fixture("removed-session-config-key"))).rejects.toThrow(
      /declares "sessionConfig".*`execute`/s,
    );
  });

  test("rejects two workflows sharing a name", async () => {
    await expect(loadConfig(fixture("duplicate-workflow"))).rejects.toThrow(
      /Workflow "issueFlow" .* is defined twice/,
    );
  });

  test("keeps cron entries as declared", async () => {
    const loaded = await loadConfig(fixture("cron-project"));

    expect(loaded.config.crons).toEqual({
      refreshFeed: { cron: "*/5 * * * *", script: "scripts/refresh-feed.ts" },
      nightlyReport: { cron: "30 2 * * *", script: "scripts/report.ts", cwd: "../reports" },
    });
  });

  test("rejects a cron expression that does not parse", async () => {
    await expect(loadConfig(fixture("bad-cron"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("bad-cron"))).rejects.toThrow(
      /crons\.tick\.cron: not a valid cron expression/,
    );
  });

  test("rejects a cron expression that never matches a date", async () => {
    await expect(loadConfig(fixture("dead-cron"))).rejects.toThrow(/never matches a date/);
  });

  test("rejects a cron entry in the reserved namespace", async () => {
    await expect(loadConfig(fixture("reserved-cron"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("reserved-cron"))).rejects.toThrow(
      /Cron "stelis.tick" .* reserved/,
    );
  });

  test("rejects a cron entry reusing a task type from `tasks`", async () => {
    await expect(loadConfig(fixture("cron-task-collision"))).rejects.toThrow(
      /Cron "review" .* reuses a task type declared in `tasks`/,
    );
  });

  test("keeps a declared port", async () => {
    expect((await loadConfig(fixture("valid"))).config.port).toBe(4321);
  });

  // Otherwise the failure is a raw ERR_SOCKET_BAD_PORT from the listen call,
  // long after the loader has promised the config is good.
  test("rejects a port outside the valid range", async () => {
    await expect(loadConfig(fixture("bad-port"))).rejects.toThrow(
      /port: "port" must be a whole number between 0 and 65535/,
    );
  });

  test("maps task keys to their type names", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.taskTypeOf(loaded.config.tasks.shipOrder)).toBe("shipOrder");
    expect(loaded.taskTypeOf(loaded.config.tasks.cancelOrder)).toBe("cancelOrder");

    const unregistered = task({
      input: z.object({}),
      prompt: () => "unregistered",
      onSuccess: event("Unregistered", z.object({})),
      onFail: event("UnregisteredFail", z.object({})),
    });
    expect(loaded.taskTypeOf(unregistered)).toBeUndefined();
  });

  test("rejects a missing default export", async () => {
    await expect(loadConfig(fixture("no-default"))).rejects.toThrow(/default export/);
  });

  test("rejects duplicate event names", async () => {
    await expect(loadConfig(fixture("duplicate-events"))).rejects.toThrow(
      /[Dd]uplicate event name/,
    );
  });

  test("rejects an events record holding a value that is not an event definition", async () => {
    await expect(loadConfig(fixture("non-event-export"))).rejects.toThrow(
      /Export "comment" is not an event definition/,
    );
  });

  test("loads commands as a registry of their own", async () => {
    const loaded = await loadConfig(fixture("workflow-project"));

    expect([...loaded.commands.keys()]).toEqual(["SlowRequested"]);
    expect(loaded.events.has("SlowRequested")).toBe(false);
  });

  test("rejects a command with two handlers, naming both", async () => {
    await expect(loadConfig(fixture("duplicate-command-handler"))).rejects.toThrow(
      /Command "Summarize" has two handlers: workflow "first" and workflow "second"/,
    );
  });

  test("a handler is a command's one handler, and `emitFromUi` loads", async () => {
    const loaded = await loadConfig(fixture("handler-project"));
    expect(loaded.config.handlers.map((def) => def.trigger.name)).toEqual(["Hide"]);
    expect(loaded.config.emitFromUi).toBe(false);
  });

  test("rejects a command with both a workflow and a handler", async () => {
    await expect(loadConfig(fixture("handler-and-workflow"))).rejects.toThrow(
      /Command "Summarize" has two handlers: workflow "flow" and handler for "Summarize"/,
    );
  });

  test("rejects a command nothing handles", async () => {
    await expect(loadConfig(fixture("command-without-handler"))).rejects.toThrow(
      /Command "Summarize" has no handler/,
    );
  });

  test("rejects a command sharing its name with an event", async () => {
    await expect(loadConfig(fixture("command-named-like-event"))).rejects.toThrow(
      /Command "Summarize" .* shares its name with an event/,
    );
  });

  test("reports a missing config file distinctly from a Node-version problem", async () => {
    await expect(loadConfig(fixture("does-not-exist"))).rejects.toThrow(
      /No config\.ts or config\.js found/,
    );
  });

  test("surfaces the user's own error when config.ts throws while loading", async () => {
    await expect(loadConfig(fixture("throws-on-load"))).rejects.toThrow(/boom from config\.ts/);
  });

  test("rejects a config missing the required events field", async () => {
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(/"events"/);
  });

  test("rejects a config missing the required db field", async () => {
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(/"db"/);
  });

  test("rejects two task keys sharing the same definition", async () => {
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(
      /shipOrder.*alsoShipOrder|alsoShipOrder.*shipOrder/,
    );
  });

  test("rejects a task key in the reserved namespace", async () => {
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(ConfigError);
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(
      /stelis\.workflow\.step.*reserved|reserved.*stelis\.workflow\.step/,
    );
  });
});
