import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/eventsourcing/definitions/command.js";
import { event } from "../../core/eventsourcing/definitions/event.js";
import {
  defineHandler,
  defineProcessManager,
} from "../../core/runs/definitions/reaction.js";
import { placeProcess } from "../placement.js";

const Build = command("Build", z.object({}));
const Note = command("Note", z.object({}));
const Plugin = command("plugin.Do", z.object({}));
const Ended = event("Ended", z.object({}));
const build = defineHandler({ trigger: Build, handler: async () => {} });
const note = defineHandler({ trigger: Note, handler: async () => {} });
const plugin = defineHandler({ trigger: Plugin, handler: async () => {} });
const manager = defineProcessManager({
  trigger: Ended,
  handler: async () => {},
});
const grouped = {
  groups: {
    local: {
      handlers: [note],
      processManagers: { startNext: manager },
      readModels: {},
    },
    macOs: {
      handlers: [build],
      processManagers: { listen: manager },
      readModels: {},
    },
  },
};

test("with no arguments a process runs the API and every group", () => {
  const placement = placeProcess(grouped, {});

  expect(placement).toMatchObject({
    api: true,
    groups: ["local", "macOs"],
    split: false,
  });
  expect([build, note, plugin].every(placement.runsHandler)).toBe(true);
  expect(
    ["startNext", "listen", "plugin.watch"].every(placement.runsProcessManager),
  ).toBe(true);
});

test("a process with the API and one group runs that group and everything outside a group", () => {
  const placement = placeProcess(grouped, { api: true, groups: ["local"] });

  expect(placement).toMatchObject({
    api: true,
    groups: ["local"],
    split: true,
  });
  expect([note, plugin].every(placement.runsHandler)).toBe(true);
  expect(placement.runsHandler(build)).toBe(false);
  expect(
    ["startNext", "plugin.watch"].every(placement.runsProcessManager),
  ).toBe(true);
  expect(placement.runsProcessManager("listen")).toBe(false);
});

test("a process without the API runs only its groups", () => {
  const placement = placeProcess(grouped, { groups: ["macOs"] });

  expect(placement).toMatchObject({ api: false, split: true });
  expect(placement.runsHandler(build)).toBe(true);
  expect([note, plugin].some(placement.runsHandler)).toBe(false);
  expect(placement.runsProcessManager("listen")).toBe(true);
  expect(["startNext", "plugin.watch"].some(placement.runsProcessManager)).toBe(
    false,
  );
});

test("a process with the API runs a read model that no group lists, and a process without the API does not", () => {
  expect(
    placeProcess(grouped, { api: true }).runsReadModel("shop.orders"),
  ).toBe(true);
  expect(
    placeProcess(grouped, { groups: ["macOs"] }).runsReadModel("shop.orders"),
  ).toBe(false);
});

test("a group the config does not name fails and lists the ones it does", () => {
  expect(() => placeProcess(grouped, { groups: ["linux"] })).toThrow(
    'Group "linux" is not in `groups`. The groups are: local, macOs.',
  );
  expect(() => placeProcess({ groups: {} }, { groups: ["linux"] })).toThrow(
    /names no group, so `stelis start` takes no group/,
  );
});

test("a config without groups runs everything with the API", () => {
  const flat = { groups: {} };

  expect(placeProcess(flat, {})).toMatchObject({ api: true, split: false });
  expect(placeProcess(flat, {}).runsHandler(build)).toBe(true);
  expect(placeProcess(flat, {}).runsProcessManager("startNext")).toBe(true);
  expect(placeProcess(flat, { api: true }).split).toBe(false);
});
