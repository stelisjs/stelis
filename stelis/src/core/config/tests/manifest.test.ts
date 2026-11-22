import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { withStelisEntries } from "../../../main/registries.js";
import { command, query } from "../../eventsourcing/definitions/command.js";
import { event } from "../../eventsourcing/definitions/event.js";
import { cron } from "../../runs/definitions/cron.js";
import {
  defineHandler,
  defineProcessManager,
  defineRunHandler,
} from "../../runs/definitions/reaction.js";
import { executeCliCommandHandler } from "../../runs/handlers/execute-cli-command.js";
import {
  ExecuteCliCommand,
  ReadUserRole,
} from "../../system/commands/stelis-commands.js";
import { RunFailed, RunSucceeded } from "../../system/events/stelis-events.js";
import { central } from "../definitions/api.js";
import {
  resolveConfig,
  type Group,
  type StelisConfig,
} from "../services/config.js";
import { buildManifest } from "../services/manifest.js";

const RequestSample = command("RequestSample", z.object({ tile: z.string() }));
const ReadStudio = query("ReadStudio", z.object({ studio: z.string() }));
const SampleRequested = event(
  "SampleRequested",
  z.object({ tile: z.string() }),
  {
    version: 2,
    upcast: { 1: (payload) => payload },
  },
);
const URL = "https://tiles-functions.example.workers.dev";

function config(functions: Group = {}): StelisConfig {
  return {
    api: central({
      url: "https://central.example.com",
      app: "tiles",
      origins: ["https://tiles.example.com"],
    }),
    events: { SampleRequested },
    commands: { RequestSample, ReadStudio },
    roles: { customer: [ReadStudio, RequestSample, SampleRequested] },
    groups: {
      functions: {
        handlers: [
          defineHandler({ trigger: RequestSample, handler: async () => {} }),
          defineHandler({ trigger: ReadStudio, handler: async () => ({}) }),
          defineHandler({ trigger: ReadUserRole, handler: async () => ({}) }),
          ...(functions.handlers ?? []),
        ],
        processManagers: {
          visualiserSessionEnded: defineProcessManager({
            trigger: [RunSucceeded, RunFailed],
            handler: async () => {},
          }),
          ...functions.processManagers,
        },
      },
      laptop: {
        handlers: [executeCliCommandHandler],
        processManagers: {
          nightly: defineProcessManager({
            trigger: cron("0 3 * * *"),
            handler: async () => {},
          }),
        },
      },
    },
  };
}

function manifest(source: StelisConfig, group = "functions") {
  const loaded = resolveConfig(source, "config.ts");
  const { api } = loaded.config;
  if (api.kind !== "central") {
    throw new Error("The test config is central.");
  }
  return buildManifest(
    { ...withStelisEntries(loaded), config: { ...loaded.config, api } },
    group,
    URL,
  );
}

test("the manifest names the function, places each entry in the group that lists its handler, and carries schemas, roles and origins", () => {
  const built = manifest(config());

  expect(built.function).toEqual({ group: "functions", url: URL });
  expect(built.commands["RequestSample"]).toEqual({
    group: "functions",
    schema: expect.objectContaining({
      type: "object",
      properties: { tile: { type: "string" } },
    }),
  });
  expect(built.commands[ExecuteCliCommand.name]?.group).toBe("laptop");
  expect(built.commands["stelis.SendChatMessage"]).not.toHaveProperty("group");
  expect(built.queries["ReadStudio"]?.group).toBe("functions");
  expect(built.queries[ReadUserRole.name]?.group).toBe("functions");
  expect(built.events["SampleRequested"]).toMatchObject({
    version: 2,
    schema: { type: "object" },
  });
  expect(built.events[RunSucceeded.name]?.version).toBe(1);
  expect(built.processManagers).toEqual({
    visualiserSessionEnded: {
      group: "functions",
      triggers: [
        { event: "stelis.RunSucceeded" },
        { event: "stelis.RunFailed" },
      ],
    },
    nightly: { group: "laptop", triggers: [{ cron: "0 3 * * *" }] },
  });
  expect(built.roles).toEqual({
    customer: ["ReadStudio", "RequestSample", "SampleRequested"],
  });
  expect(built.origins).toEqual(["https://tiles.example.com"]);
  expect(JSON.parse(JSON.stringify(built))).toEqual(built);
});

test("a function group refuses a process manager with debounce or a concurrency key", () => {
  const debounced = config({
    processManagers: {
      settle: defineProcessManager({
        trigger: SampleRequested,
        debounce: 500,
        concurrency: { key: (sampled) => sampled.payload.tile },
        handler: async () => {},
      }),
    },
  });

  expect(() => manifest(debounced)).toThrow(
    'Process manager "settle" in group "functions" sets `debounce` and a `concurrency.key`, ' +
      "which needs state kept between triggers. A function group runs each trigger on its own, " +
      "so list this process manager in a group that `stelis start` runs.",
  );
});

test("a function group refuses a handler that starts runs, and a group the config does not name", () => {
  const Render = command("Render", z.object({}));
  const steps = config({
    handlers: [defineRunHandler({ trigger: Render, handler: async () => {} })],
  });
  steps.commands = { ...steps.commands, Render };

  expect(() => manifest(steps)).toThrow(
    'Handler for "Render" in group "functions" starts runs, which needs a `stelis start` process.',
  );
  expect(() => manifest(config(), "cloud")).toThrow(
    'Group "cloud" is not in `groups`. The groups are: functions, laptop.',
  );
});
