import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { buildEventRegistry, event } from "../../core/eventsourcing/definitions/event.js";
import { EventLog } from "../../core/eventsourcing/services/event-log.js";
import { defineProcessManager } from "../../core/runs/definitions/reaction.js";
import { Machines } from "../../core/runs/services/machines.js";
import {
  MachineStarted,
  MachineStopped,
  stelisEvents,
} from "../../core/system/events/stelis-events.js";
import { MemorySignals } from "../../core/runs/services/memory-signals.js";
import { MemoryStore } from "../../testing/memory-store.js";
import { chatHandlers } from "../../core/bots/handlers/chat-handlers.js";
import { assertGroupsFree } from "../machine.js";

const Ended = event("Ended", z.object({}));
const listen = defineProcessManager({ trigger: Ended, handler: async () => {} });
const config = {
  groups: {
    local: { handlers: [], processManagers: {} },
    myMac: { handlers: [], processManagers: { listen } },
  },
};

async function machinesSeeing(
  started: { machineId: string; machine: string; groups: string[] }[],
  stopped: string[] = [],
): Promise<Machines> {
  const log = new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry(stelisEvents),
  });
  for (const announced of started) {
    await log.append(MachineStarted.create(announced), { origin: "stelis" });
  }
  for (const machineId of stopped) {
    const { machine } = started.find((announced) => announced.machineId === machineId)!;
    await log.append(MachineStopped.create({ machineId, machine, reason: "stopped" }), {
      origin: "stelis",
    });
  }
  const machines = new Machines({
    log,
    signals: new MemorySignals(),
    commands: () => [],
    runs: { all: () => [], fail: async () => {} },
  });
  await machines.start();
  return machines;
}

const self = { machineId: "self", machine: "studio" };

test("a group with process managers that another live process runs cannot start again", async () => {
  const machines = await machinesSeeing([
    { machineId: "m1", machine: "laptop", groups: ["myMac"] },
  ]);

  expect(() => assertGroupsFree(config, machines, self, ["myMac"])).toThrow(
    'Group "myMac" holds process managers and already runs in "laptop".',
  );
  await machines.stop();
});

test("the group that hosts the bots cannot start in a second process", async () => {
  const machines = await machinesSeeing([{ machineId: "m1", machine: "laptop", groups: ["bots"] }]);
  const withBots = {
    groups: { ...config.groups, bots: { handlers: [...chatHandlers], processManagers: {} } },
  };

  expect(() => assertGroupsFree(withBots, machines, self, ["bots"])).toThrow(
    'Group "bots" hosts the bots and already runs in "laptop".',
  );
  await machines.stop();
});

test("a group without process managers, a stopped process, or one under the same name does not block", async () => {
  const machines = await machinesSeeing(
    [
      { machineId: "m1", machine: "laptop", groups: ["local"] },
      { machineId: "m2", machine: "desktop", groups: ["myMac"] },
      { machineId: "m3", machine: "studio", groups: ["myMac"] },
    ],
    ["m2"],
  );

  expect(() => assertGroupsFree(config, machines, self, ["local", "myMac"])).not.toThrow();
  await machines.stop();
});

test("a process announced before it named its groups reads as running none", async () => {
  expect(MachineStarted.version).toBe(2);
  expect(MachineStarted.upcast[1]!({ machineId: "m1", machine: "laptop" })).toEqual({
    machineId: "m1",
    machine: "laptop",
    groups: [],
  });
});
