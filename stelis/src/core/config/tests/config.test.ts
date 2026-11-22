import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { z } from "zod";
import {
  assertEveryCommandHandled,
  assertOneHandlerPerCommand,
  resolveConfig,
} from "../services/config.js";
import {
  buildCommandRegistry,
  command,
} from "../../eventsourcing/definitions/command.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { projection } from "../../eventsourcing/definitions/projection.js";
import {
  defineHandler,
  defineProcessManager,
  type ProcessManagerTrigger,
} from "../../runs/definitions/reaction.js";
import { ConfigError, DEFAULT_PORT, loadConfig } from "../../../index.js";
import { defineSessionType } from "../../sessions/definitions/session-type.js";
import { CommandHandled } from "../../system/events/stelis-events.js";
import {
  OpenChat,
  ReadRegistry,
  ReadSessionTitle,
  ReadUserRole,
  stelisCommands,
} from "../../system/commands/stelis-commands.js";
import {
  chatHandlers,
  openChatHandler,
} from "../../bots/handlers/chat-handlers.js";
import { executeCliCommandHandler } from "../../runs/handlers/execute-cli-command.js";
import { reopenRunHandler } from "../../runs/handlers/reopen-run.js";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../../sessions/handlers/session-handlers.js";
import { central, local } from "../definitions/api.js";

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../../../test/fixtures",
);
const fixture = (name: string) => resolve(fixtures, name);

describe("loadConfig", () => {
  test("loads and validates a valid config on Node 24", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.config.api).toMatchObject({
      kind: "local",
      db: "postgres://stelis:stelis@localhost:5432/stelis",
    });
    expect([...loaded.events.keys()].sort()).toEqual([
      "OrderPlaced",
      "OrderShipped",
    ]);
  });

  test("loads a plain config.js", async () => {
    const loaded = await loadConfig(fixture("valid-js"));

    expect(loaded.config.api).toMatchObject({
      kind: "local",
      db: "postgres://stelis:stelis@localhost:5432/stelis",
    });
    expect([...loaded.events.keys()]).toEqual(["OrderPlaced"]);
  });

  test("defaults missing process managers", async () => {
    const loaded = await loadConfig(fixture("defaults"));

    expect(loaded.config.seedData).toEqual([]);
    expect(loaded.config.processManagers).toEqual({});
    expect(loaded.config.dynamicBotTemplates).toEqual([]);
    expect(loaded.config.mcp).toEqual({ tools: [] });
    expect(loaded.config.api).toMatchObject({ port: DEFAULT_PORT });
  });

  test("rejects initial events that are not a list", async () => {
    await expect(loadConfig(fixture("invalid-seed-data"))).rejects.toThrow(
      '"seedData" must be a list of events',
    );
  });

  test("loads bots with their registered command tools", async () => {
    const loaded = await loadConfig(fixture("bot-valid"));
    const fixtureModule =
      await import("../../../../test/fixtures/bot-valid/config.ts");

    expect(loaded.config.bots).toEqual([fixtureModule.helper]);
    expect(loaded.config.bots[0]!.mcpTools).toEqual([fixtureModule.Rebase]);
  });

  test("loads dynamic bot helpers and inline templates with empty tool defaults", async () => {
    const { config } = await loadConfig(fixture("dynamic-bot-valid"));
    expect(config.dynamicBotTemplates.map((template) => template.name)).toEqual(
      ["claude", "codex"],
    );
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

  test("loads a bot with a registered command tool", async () => {
    const loaded = await loadConfig(fixture("bot-command-valid"));
    expect(loaded.config.bots[0]!.mcpTools[0]).toBe(
      loaded.commands.get("Read"),
    );
    expect(loaded.config.mcp.tools).toEqual([loaded.commands.get("Read")]);
  });

  test("loads a bot tool listed with options", async () => {
    const loaded = await loadConfig(fixture("bot-receipt-tool-valid"));
    expect(loaded.config.bots[0]!.mcpTools[0]).toMatchObject({
      name: "Read",
      await: false,
    });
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

  test("rejects two tools sharing a name", async () => {
    await expect(
      loadConfig(fixture("bot-tool-name-collision")),
    ).rejects.toThrow(/tool name "Read" twice/);
  });

  test("rejects two bots sharing an ID", async () => {
    await expect(loadConfig(fixture("bot-duplicate"))).rejects.toThrow(
      /Bot "helper".*defined twice/,
    );
  });

  test("rejects a bot tool that is a process manager", async () => {
    await expect(loadConfig(fixture("bot-tool-event-trigger"))).rejects.toThrow(
      /Bot "helper".*lists a tool that is not a command or a query/,
    );
  });

  test("allows display names shared with other bots", async () => {
    const { config } = await loadConfig(fixture("bot-name-collision"));
    expect(config.bots.map((bot) => bot.id)).toEqual(["first", "second"]);
    expect(config.bots.map((bot) => bot.name)).toEqual(["helper", "helper"]);
  });

  test("rejects a config still declaring the removed `pipelines` key", async () => {
    await expect(loadConfig(fixture("removed-pipelines-key"))).rejects.toThrow(
      /declares "pipelines".*`handlers`.*`processManagers`/s,
    );
  });

  test("rejects a config still declaring the removed `tasks` key", async () => {
    await expect(loadConfig(fixture("removed-tasks-key"))).rejects.toThrow(
      /declares "tasks".*`stelis.ExecuteCliCommand`/s,
    );
  });

  test("rejects a config still declaring the removed `sessionConfig` key", async () => {
    await expect(
      loadConfig(fixture("removed-session-config-key")),
    ).rejects.toThrow(/declares "sessionConfig".*`stelis.RunAgentSession`/s);
  });

  test("rejects a config still declaring the removed `emitFromUi` key", async () => {
    await expect(
      loadConfig(fixture("removed-emit-from-ui-key")),
    ).rejects.toThrow(/declares "emitFromUi".*`POST \/api\/commands`/s);
  });

  test("rejects the removed `workflows` key, naming handlers and process managers", async () => {
    await expect(loadConfig(fixture("removed-workflows-key"))).rejects.toThrow(
      /declares "workflows".*`handlers`.*`defineHandler`.*`processManagers`.*`defineProcessManager`/s,
    );
  });

  test("reports an invalid process manager as a config error", async () => {
    const loading = loadConfig(fixture("invalid-process-manager"));
    await expect(loading).rejects.toThrow(ConfigError);
    await expect(loading).rejects.toThrow(
      /Invalid "processManagers" in config at ".*config\.ts": Process manager "unscheduled" needs at least one trigger/,
    );
  });

  test("loads process managers with cron triggers", async () => {
    const loaded = await loadConfig(fixture("cron-project"));
    expect(
      Object.entries(loaded.config.processManagers).map(
        ([name, { trigger }]) => [
          name,
          (trigger as ProcessManagerTrigger).kind,
        ],
      ),
    ).toEqual([
      ["refreshFeed", "cron"],
      ["nightlyReport", "cron"],
    ]);
  });

  test("rejects invalid and impossible cron triggers", async () => {
    await expect(loadConfig(fixture("bad-cron"))).rejects.toThrow(
      /five fields/,
    );
    await expect(loadConfig(fixture("dead-cron"))).rejects.toThrow(
      /never matches a date/,
    );
  });

  test("rejects the removed crons config with migration guidance", async () => {
    await expect(loadConfig(fixture("removed-crons-key"))).rejects.toThrow(
      /declares "crons".*trigger: cron/,
    );
  });

  test("keeps a declared port", async () => {
    expect((await loadConfig(fixture("valid"))).config.api).toMatchObject({
      port: 4321,
    });
  });

  test("rejects a port outside the valid range", async () => {
    await expect(loadConfig(fixture("bad-port"))).rejects.toThrow(
      /api\.port: "port" must be a whole number between 0 and 65535/,
    );
  });

  test("rejects a missing default export", async () => {
    await expect(loadConfig(fixture("no-default"))).rejects.toThrow(
      /default export/,
    );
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
    const loaded = await loadConfig(fixture("step-project"));

    expect([...loaded.commands.keys()]).toEqual([
      "SlowRequested",
      "AssignIssue",
    ]);
    expect(loaded.events.has("SlowRequested")).toBe(false);
  });

  test("rejects a command with two handlers", async () => {
    await expect(
      loadConfig(fixture("duplicate-command-handler")),
    ).rejects.toThrow(
      /Command "Summarize" has two handlers\. A command is handled by exactly one handler\./,
    );
  });

  test("a handler is a command's one handler", async () => {
    const loaded = await loadConfig(fixture("handler-project"));
    expect(loaded.config.handlers.map((def) => def.trigger.name)).toEqual([
      "Hide",
    ]);
  });

  test("rejects a handler triggered by an event, naming defineProcessManager", async () => {
    const loading = loadConfig(fixture("handler-on-event"));
    await expect(loading).rejects.toThrow(ConfigError);
    await expect(loading).rejects.toThrow(
      /Invalid "handlers" in config at ".*config\.ts": A handler triggers on event "Summarized".*defineProcessManager/,
    );
  });

  test("rejects a command nothing handles", async () => {
    await expect(
      loadConfig(fixture("command-without-handler")),
    ).rejects.toThrow(/Command "Summarize" has no handler/);
  });

  test("rejects a command sharing its name with an event", async () => {
    await expect(
      loadConfig(fixture("command-named-like-event")),
    ).rejects.toThrow(/Command "Summarize" .* shares its name with an event/);
  });

  test("reports a missing config file distinctly from a Node-version problem", async () => {
    await expect(loadConfig(fixture("does-not-exist"))).rejects.toThrow(
      /No config\.ts or config\.js found/,
    );
  });

  test("surfaces the user's own error when config.ts throws while loading", async () => {
    await expect(loadConfig(fixture("throws-on-load"))).rejects.toThrow(
      /boom from config\.ts/,
    );
  });

  test("rejects a config missing the required events field", async () => {
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("missing-events"))).rejects.toThrow(
      /"events"/,
    );
  });

  test("rejects a config missing the required api field", async () => {
    await expect(loadConfig(fixture("missing-api"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("missing-api"))).rejects.toThrow(
      /"api" is required/,
    );
  });
});

describe("api", () => {
  test("a top-level db or port fails and points to api", () => {
    expect(() =>
      resolveConfig({ db: "postgres://localhost/stelis", events: {} }, "c.ts"),
    ).toThrow(
      'Config at "c.ts" declares "db": Set the database in `api`: `api: local({ db, port })`, with `local` from "stelisjs".',
    );
    expect(() =>
      resolveConfig(
        {
          api: local({ db: "postgres://localhost/stelis" }),
          port: 1,
          events: {},
        },
        "c.ts",
      ),
    ).toThrow(/declares "port": Set the port in `api`/);
  });

  test("a central API keeps its URL and app", () => {
    const api = central({ url: "https://api.example.com", app: "tiles" });

    expect(resolveConfig({ api, events: {} }, "c.ts").config.api).toEqual({
      kind: "central",
      url: "https://api.example.com",
      app: "tiles",
    });
    expect(() =>
      resolveConfig(
        { api: central({ url: "not a url", app: "tiles" }), events: {} },
        "c.ts",
      ),
    ).toThrow(/api\.url: "api\.url" is the URL of the central API/);
  });

  test("a local API keeps the origins that may call it", () => {
    const origins = ["https://tiles.example.com"];

    expect(
      resolveConfig({ api: local({ origins }), events: {} }, "c.ts").config.api,
    ).toEqual({
      kind: "local",
      port: DEFAULT_PORT,
      origins,
    });
    expect(() =>
      resolveConfig(
        { api: local({ origins: ["tiles.example.com"] }), events: {} },
        "c.ts",
      ),
    ).toThrow(/each entry in "api\.origins" is a URL/);
  });
});

test("command ownership checks every handler against the commands", () => {
  const First = command("First", z.object({}));
  const Second = command("Second", z.object({}));
  const handleFirst = defineHandler({ trigger: First, async handler() {} });
  const handleSecond = defineHandler({ trigger: Second, async handler() {} });
  const commands = buildCommandRegistry({ First, Second });
  expect(() =>
    assertOneHandlerPerCommand(
      { handlers: [handleFirst, handleSecond] },
      commands,
    ),
  ).not.toThrow();
  expect(() =>
    assertOneHandlerPerCommand(
      {
        handlers: [
          handleFirst,
          handleSecond,
          defineHandler({ trigger: Second, async handler() {} }),
        ],
      },
      commands,
    ),
  ).toThrow(/Second.*two handlers/);
  expect(() =>
    assertOneHandlerPerCommand({ handlers: [handleFirst] }, commands),
  ).toThrow(/Command "Second" has no handler/);
  expect(() =>
    assertOneHandlerPerCommand(
      { handlers: [handleFirst, handleSecond] },
      buildCommandRegistry({ First }),
    ),
  ).toThrow(/Second.*not in/);
});

test("a UI entry keeps its status bar style, with the version opacity between 0 and 1", () => {
  const config = { api: local({ db: "unused" }), events: {} };
  const ui = {
    port: 5000,
    entrypoint: "./ui",
    statusBar: { background: "none", border: "none", versionOpacity: 0.5 },
  };
  expect(resolveConfig({ ...config, ui: [ui] }, "config.ts").config.ui).toEqual(
    [ui],
  );
  expect(() =>
    resolveConfig(
      { ...config, ui: [{ ...ui, statusBar: { versionOpacity: 2 } }] },
      "config.ts",
    ),
  ).toThrow(/versionOpacity/);
});

test("session types need their own ids and tools listed in mcp.tools", () => {
  const Read = command("Read", z.object({}));
  const config = {
    api: local({ db: "unused" }),
    events: {},
    commands: { Read },
    handlers: [defineHandler({ trigger: Read, handler: async () => {} })],
  };
  const fix = defineSessionType({ id: "fix", prompt: "", tools: [Read] });
  expect(
    resolveConfig(
      { ...config, mcp: { tools: [Read] }, sessionTypes: [fix] },
      "config.ts",
    ).config.sessionTypes,
  ).toEqual([fix]);
  expect(() =>
    resolveConfig(
      { ...config, mcp: { tools: [Read] }, sessionTypes: [fix, fix] },
      "config.ts",
    ),
  ).toThrow(/Session type "fix" .* is defined twice/);
  expect(() =>
    resolveConfig({ ...config, sessionTypes: [fix] }, "config.ts"),
  ).toThrow(/Session type "fix" tool "Read" must be listed in mcp.tools/);
  expect(() =>
    resolveConfig(
      { ...config, sessionTypes: [{ id: "fix" } as never] },
      "config.ts",
    ),
  ).toThrow(/must come from defineSessionType/);
  expect(() => defineSessionType({ id: "a b", prompt: "" })).toThrow(
    /letters, digits/,
  );
});

test("cacheProjections takes only projections", () => {
  const config = { api: local({ db: "unused" }), events: {} };
  const Added = event("Added", z.object({}));
  const count = projection([Added], {
    initial: () => 0,
    reduce: (total) => total + 1,
  });
  expect(
    resolveConfig({ ...config, cacheProjections: [count] }, "config.ts").config
      .cacheProjections,
  ).toEqual([count]);
  expect(() =>
    resolveConfig(
      { ...config, cacheProjections: [{ initial: () => 0 }] },
      "config.ts",
    ),
  ).toThrow(/must be a projection/);
});

describe("roles", () => {
  const Added = event("Added", z.object({}));
  const Add = command("Add", z.object({}));
  const add = defineHandler({ trigger: Add, handler: async () => {} });
  const readUserRole = defineHandler({
    trigger: ReadUserRole,
    handler: async () => ({}),
  });
  const config = {
    api: local({ db: "unused" }),
    events: { Added },
    commands: { Add },
    handlers: [add, readUserRole],
  };

  test("list only registered definitions", () => {
    expect(
      resolveConfig(
        {
          ...config,
          roles: { user: [Add, Added, CommandHandled, ReadRegistry] },
        },
        "config.ts",
      ).config.roles,
    ).toEqual({ user: [Add, Added, CommandHandled, ReadRegistry] });
    const Stray = command("Add", z.object({}));
    expect(() =>
      resolveConfig({ ...config, roles: { user: [Stray] } }, "config.ts"),
    ).toThrow(
      /Role "user" .* lists "Add", which is not in `events` or `commands`/,
    );
  });

  test("need a ReadUserRole handler, and the handler needs roles", () => {
    expect(() =>
      resolveConfig(
        { ...config, handlers: [add], roles: { user: [Add] } },
        "config.ts",
      ),
    ).toThrow(/sets `roles` but no handler answers `stelis.ReadUserRole`/);
    expect(() => resolveConfig(config, "config.ts")).toThrow(
      /answers `stelis.ReadUserRole` but sets no `roles`/,
    );
  });

  test("never list ReadUserRole", () => {
    expect(() =>
      resolveConfig(
        { ...config, roles: { user: [ReadUserRole] } },
        "config.ts",
      ),
    ).toThrow(
      /Role "user" .* lists "stelis.ReadUserRole", which only full access may ask/,
    );
  });

  test("a config still setting roleOf points to the handler", () => {
    expect(() =>
      resolveConfig(
        { ...config, roles: { user: [Add] }, roleOf: () => "user" },
        "config.ts",
      ),
    ).toThrow(/declares "roleOf": Answer the `stelis.ReadUserRole` query/);
  });
});

describe("groups", () => {
  const Build = command("Build", z.object({}));
  const Note = command("Note", z.object({}));
  const Ended = event("Ended", z.object({}));
  const build = defineHandler({ trigger: Build, handler: async () => {} });
  const note = defineHandler({ trigger: Note, handler: async () => {} });
  const startNext = defineProcessManager({
    trigger: Ended,
    handler: async () => {},
  });
  const listen = defineProcessManager({
    trigger: Ended,
    handler: async () => {},
  });
  const base = {
    api: local({ db: "unused" }),
    events: { Ended },
    commands: { Build, Note },
  };

  test("each group keeps its handlers and process managers, and the config holds every one", () => {
    const { config } = resolveConfig(
      {
        ...base,
        groups: {
          local: { handlers: [note], processManagers: { startNext } },
          macOs: {
            handlers: [build, executeCliCommandHandler],
            processManagers: { listen },
          },
        },
      },
      "config.ts",
    );

    expect(config.groups).toEqual({
      local: { handlers: [note], processManagers: { startNext } },
      macOs: {
        handlers: [build, executeCliCommandHandler],
        processManagers: { listen },
      },
    });
    expect(config.handlers).toEqual([note, build, executeCliCommandHandler]);
    expect(config.processManagers).toEqual({ startNext, listen });
  });

  test("a group may leave out handlers or process managers", () => {
    const { config } = resolveConfig(
      {
        ...base,
        groups: {
          local: { handlers: [note, build] },
          discord: { processManagers: { listen } },
        },
      },
      "config.ts",
    );

    expect(config.groups).toEqual({
      local: { handlers: [note, build], processManagers: {} },
      discord: { handlers: [], processManagers: { listen } },
    });
  });

  test("a config without groups names none", () => {
    const { config } = resolveConfig(
      { ...base, handlers: [note, build], processManagers: { startNext } },
      "config.ts",
    );

    expect(config.groups).toEqual({});
    expect(config.handlers).toEqual([note, build]);
    expect(config.processManagers).toEqual({ startNext });
  });

  test("handlers keyed by group name point to groups", () => {
    expect(() =>
      resolveConfig(
        { ...base, handlers: { local: [note], macOs: [build] } },
        "config.ts",
      ),
    ).toThrow(
      /"handlers" must be a list. To place handlers in a group, list them under `groups`/,
    );
  });

  test("a config with groups lists no top-level handlers or process managers", () => {
    const groups = { local: { handlers: [note, build] } };
    expect(() =>
      resolveConfig({ ...base, groups, handlers: [] }, "config.ts"),
    ).toThrow(
      /sets `groups` and `handlers`. With `groups`, every handler and process manager belongs in a group/,
    );
    expect(() =>
      resolveConfig(
        { ...base, groups, processManagers: { startNext } },
        "config.ts",
      ),
    ).toThrow(/sets `groups` and `processManagers`/);
  });

  test("a handler is in exactly one group, and a command has one handler across groups", () => {
    expect(() =>
      resolveConfig(
        {
          ...base,
          groups: { a: { handlers: [note, build] }, b: { handlers: [build] } },
        },
        "config.ts",
      ),
    ).toThrow(/Handler for "Build" is in groups "a" and "b"/);
    const again = defineHandler({ trigger: Build, handler: async () => {} });
    expect(() =>
      resolveConfig(
        {
          ...base,
          groups: { a: { handlers: [note, build] }, b: { handlers: [again] } },
        },
        "config.ts",
      ),
    ).toThrow(/Command "Build" has two handlers/);
  });

  test("a process manager name is unique across groups", () => {
    expect(() =>
      resolveConfig(
        {
          ...base,
          groups: {
            a: {
              handlers: [note, build],
              processManagers: { watch: startNext },
            },
            b: { processManagers: { watch: listen } },
          },
        },
        "config.ts",
      ),
    ).toThrow(/Process manager "watch" is in groups "a" and "b"/);
  });

  test("a group name is a word the command line can pass", () => {
    expect(() =>
      resolveConfig(
        { ...base, groups: { "mac os": { handlers: [note, build] } } },
        "config.ts",
      ),
    ).toThrow(/Group name "mac os" must start with a letter/);
  });

  test("a group holds only handlers and process managers", () => {
    expect(() =>
      resolveConfig(
        { ...base, groups: { local: { handlers: [note, build], bots: [] } } },
        "config.ts",
      ),
    ).toThrow(/groups.local: Unrecognized key/);
  });

  test("the chat handlers are listed in one group", () => {
    const [sendChatMessage, ...rest] = chatHandlers;
    expect(
      resolveConfig(
        {
          ...base,
          groups: {
            local: { handlers: [note, build] },
            myMac: { handlers: chatHandlers },
          },
        },
        "config.ts",
      ).config.groups["myMac"]!.handlers,
    ).toEqual(chatHandlers);
    expect(() =>
      resolveConfig(
        {
          ...base,
          groups: {
            local: { handlers: [note, build, sendChatMessage!] },
            myMac: { handlers: rest },
          },
        },
        "config.ts",
      ),
    ).toThrow(
      /The chat handlers are in groups "local" and "myMac". List them in one group/,
    );
  });
});

test("every stelis command whose handler is an import names the import when it has none", () => {
  const commands = buildCommandRegistry(stelisCommands);
  const others = [...commands.values()]
    .filter(
      (def) =>
        ![
          executeCliCommandHandler,
          reopenRunHandler,
          runAgentSessionHandler,
          readSessionTitleHandler,
          ...chatHandlers,
        ].some((handler) => handler.trigger === def),
    )
    .map((trigger) => defineHandler({ trigger, handler: async () => {} }));
  const imported = [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    ...chatHandlers,
  ];

  expect(() =>
    assertEveryCommandHandled(commands, [
      ...others,
      ...imported,
      readSessionTitleHandler,
    ]),
  ).not.toThrow();
  expect(() =>
    assertEveryCommandHandled(commands, [...others, ...imported]),
  ).toThrow(
    `Command "${ReadSessionTitle.name}" has no handler. Import \`readSessionTitleHandler\` from "stelisjs" and list it in \`handlers\`.`,
  );
  expect(() =>
    assertEveryCommandHandled(commands, [
      ...others,
      ...imported.filter((def) => def !== openChatHandler),
      readSessionTitleHandler,
    ]),
  ).toThrow(
    `Command "${OpenChat.name}" has no handler. Import \`chatHandlers\` from "stelisjs" and spread it into \`handlers\`.`,
  );
});
