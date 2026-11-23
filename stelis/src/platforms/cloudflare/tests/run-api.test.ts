import { afterEach, expect, test, vi } from "vite-plus/test";
import { z } from "zod";
import { chatHandlers } from "../../../core/bots/handlers/chat-handlers.js";
import { central, local } from "../../../core/config/definitions/api.js";
import type { StelisConfig } from "../../../core/config/services/config.js";
import { command } from "../../../core/eventsourcing/definitions/command.js";
import { event } from "../../../core/eventsourcing/definitions/event.js";
import {
  defineHandler,
  defineProcessManager,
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
  ...chatHandlers,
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
    'Handler for "stelis.SendChatMessage" in group "server" hosts the bots, which the Cloudflare Worker cannot run. List it in a group that a machine runs.',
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

test("runApi refuses a process manager with debounce, and checks what is in no group", () => {
  const settle = defineProcessManager({
    trigger: SampleRequested,
    debounce: 100,
    handler: async () => {},
  });

  expect(() =>
    runApi(config({ processManagers: { settle } }), ["server"]),
  ).toThrow(
    'Process manager "settle" in group "server" sets `debounce`, which the Cloudflare Worker cannot run.',
  );
  expect(() =>
    runApi(
      {
        ...config(),
        plugins: [{ name: "settler", events: {}, processManagers: { settle } }],
      },
      ["server"],
    ),
  ).toThrow('Process manager "settler.settle" in no group sets `debounce`');
  expect(() =>
    runApi(config({ processManagers: { settle } }), []),
  ).not.toThrow();
});

test("runApi refuses a central API and a group the config does not name", () => {
  expect(() =>
    runApi(
      {
        ...config(),
        api: central({ url: "https://central.example", app: "tiles" }),
      },
      [],
    ),
  ).toThrow(
    "The Worker of `runApi` holds the app's log, so the config cannot use `api: central(...)`.",
  );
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
