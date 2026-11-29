import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { channelHandlers } from "../../../core/bots/handlers/chat-handlers.js";
import { local } from "../../../core/config/definitions/api.js";
import type { StelisConfig } from "../../../core/config/services/config.js";
import { command } from "../../../core/eventsourcing/definitions/command.js";
import { event } from "../../../core/eventsourcing/definitions/event.js";
import {
  defineHandler,
  defineProcessManager,
  defineRunHandler,
} from "../../../core/runs/definitions/reaction.js";
import { executeCliCommandHandler } from "../../../core/runs/handlers/execute-cli-command.js";
import { reopenRunHandler } from "../../../core/runs/handlers/reopen-run.js";
import {
  readSessionTitleHandler,
  runAgentSessionHandler,
} from "../../../core/sessions/handlers/session-handlers.js";
import { ReadUserRole } from "../../../core/system/commands/stelis-commands.js";
import { runApi } from "../index.js";

const RequestSample = command("RequestSample", z.object({ tile: z.string() }));
const SampleRequested = event(
  "SampleRequested",
  z.object({ tile: z.string() }),
);

const machineHandlers = [
  ...channelHandlers,
  executeCliCommandHandler,
  runAgentSessionHandler,
  reopenRunHandler,
  readSessionTitleHandler,
];

function config(
  server: NonNullable<StelisConfig["groups"]>[string] = {},
): StelisConfig {
  return {
    api: local(),
    events: { SampleRequested },
    commands: { RequestSample },
    roles: { customer: [RequestSample] },
    groups: {
      server: {
        ...server,
        handlers: [
          defineHandler({ trigger: ReadUserRole, handler: async () => ({}) }),
          defineHandler({
            trigger: RequestSample,
            handler: async ({ payload }, { emit }) => {
              await emit(SampleRequested.create(payload));
            },
          }),
          ...(server.handlers ?? []),
        ],
      },
      myMac: { handlers: machineHandlers },
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
});

test("runApi gives the Log object and the Worker for a group the Worker can run", () => {
  const { Log, worker } = runApi(config(), ["server"]);

  expect(typeof Log).toBe("function");
  expect(typeof worker.fetch).toBe("function");
});

test("runApi refuses a group with a handler that starts runs or hosts the bots, naming the handler", () => {
  const base = config();
  const moved = {
    ...base,
    groups: {
      server: {
        handlers: [...base.groups!["server"]!.handlers!, ...machineHandlers],
      },
    },
  };

  expect(() => runApi(moved, ["server"])).toThrow(
    'Handler for "stelis.SendChannelMessage" in group "server" hosts the bots, which the Cloudflare Worker cannot run. List it in a group that a machine runs.',
  );
  const cli = {
    ...base,
    groups: {
      server: {
        handlers: [
          ...base.groups!["server"]!.handlers!,
          executeCliCommandHandler,
        ],
      },
      myMac: {
        handlers: machineHandlers.filter(
          (def) => def !== executeCliCommandHandler,
        ),
      },
    },
  };
  expect(() => runApi(cli, ["server"])).toThrow(
    'Handler for "stelis.ExecuteCliCommand" in group "server" starts runs',
  );
});

test("runApi runs a process manager with debounce or a concurrency key", () => {
  const settle = defineProcessManager({
    trigger: SampleRequested,
    debounce: 100,
    concurrency: { limit: 1, key: (event) => event.payload.tile },
    handler: async () => {},
  });

  expect(() =>
    runApi(config({ processManagers: { settle } }), ["server"]),
  ).not.toThrow();
});

test("runApi checks the handlers in no group", () => {
  const Render = command("renderer.Render", z.object({ tile: z.string() }));
  const render = defineRunHandler({ trigger: Render, handler: async () => {} });

  expect(() =>
    runApi(
      {
        ...config(),
        plugins: [
          {
            name: "renderer",
            events: {},
            commands: { Render },
            handlers: [render],
          },
        ],
      },
      ["server"],
    ),
  ).toThrow('Handler for "renderer.Render" in no group starts runs');
});

test("runApi refuses a group the config does not name", () => {
  expect(() => runApi(config(), ["cloud"])).toThrow(
    'Group "cloud" is not in `groups`. The groups are: server, myMac.',
  );
});

test("runApi warns when the config has no roles", () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const { roles: _roles, ...open } = config();
  const server = { handlers: open.groups!["server"]!.handlers!.slice(1) };

  runApi({ ...open, groups: { ...open.groups, server } }, ["server"]);

  expect(warn).toHaveBeenCalledWith(
    "The config has no `roles`, so this API answers only requests that carry STELIS_TOKEN.",
  );
});
