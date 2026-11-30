import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { event } from "../../../core/eventsourcing/definitions/event.js";
import { defineProcessManager } from "../../../core/runs/definitions/reaction.js";
import { MachineStarted } from "../../../core/system/events/stelis-events.js";
import { channelHandlers } from "../../../core/bots/handlers/chat-handlers.js";
import { assertGroupsFree } from "../machine.js";

const Ended = event("Ended", z.object({}));
const listen = defineProcessManager({
  trigger: Ended,
  handler: async () => {},
});
const config = {
  groups: {
    local: { handlers: [], processManagers: {}, readModels: {} },
    myMac: { handlers: [], processManagers: { listen }, readModels: {} },
  },
};

const self = { machineId: "self", machine: "studio" };

test("a group with process managers that another live process announced cannot start again", () => {
  const others = [{ machineId: "m1", machine: "laptop", groups: ["myMac"] }];

  expect(() => assertGroupsFree(config, others, self, ["myMac"])).toThrow(
    'Group "myMac" holds process managers and already runs in "laptop".',
  );
});

test("the group that hosts the bots cannot start in a second process", () => {
  const others = [{ machineId: "m1", machine: "laptop", groups: ["bots"] }];
  const withBots = {
    groups: {
      ...config.groups,
      bots: {
        handlers: [...channelHandlers],
        processManagers: {},
        readModels: {},
      },
    },
  };

  expect(() => assertGroupsFree(withBots, others, self, ["bots"])).toThrow(
    'Group "bots" hosts the bots and already runs in "laptop".',
  );
});

test("a group without process managers, or one a process under the same name runs, does not block", () => {
  const others = [
    { machineId: "m1", machine: "laptop", groups: ["local"] },
    { machineId: "m3", machine: "studio", groups: ["myMac"] },
  ];

  expect(() =>
    assertGroupsFree(config, others, self, ["local", "myMac"]),
  ).not.toThrow();
});

test("a process announced before it named its groups reads as running none", async () => {
  expect(MachineStarted.version).toBe(2);
  expect(
    MachineStarted.upcast[1]!({ machineId: "m1", machine: "laptop" }),
  ).toEqual({
    machineId: "m1",
    machine: "laptop",
    groups: [],
  });
});
