import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/eventsourcing/definitions/command.js";
import { event } from "../../core/eventsourcing/definitions/event.js";
import {
  defineHandler,
  defineProcessManager,
} from "../../core/runs/definitions/reaction.js";
import { central, local } from "../../core/config/definitions/api.js";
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
const api = { ...local({ db: "postgres://unused" }), port: 0 };
const grouped = {
  api,
  groups: {
    local: { handlers: [note], processManagers: { startNext: manager } },
    macOs: { handlers: [build], processManagers: { listen: manager } },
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

test("a group the config does not name fails and lists the ones it does", () => {
  expect(() => placeProcess(grouped, { groups: ["linux"] })).toThrow(
    'Group "linux" is not in `groups`. The groups are: local, macOs.',
  );
  expect(() =>
    placeProcess({ api, groups: {} }, { groups: ["linux"] }),
  ).toThrow(/names no group, so `stelis start` takes no group/);
});

test("a config without groups runs everything with the API", () => {
  const flat = { api, groups: {} };

  expect(placeProcess(flat, {})).toMatchObject({ api: true, split: false });
  expect(placeProcess(flat, {}).runsHandler(build)).toBe(true);
  expect(placeProcess(flat, {}).runsProcessManager("startNext")).toBe(true);
  expect(placeProcess(flat, { api: true }).split).toBe(false);
});

test("with a central API a process runs only the groups it is given", () => {
  const remote = {
    ...grouped,
    api: central({ url: "https://api.example.com", app: "tiles" }),
  };

  expect(placeProcess(remote, { groups: ["macOs"] })).toMatchObject({
    api: false,
    groups: ["macOs"],
    split: true,
  });
  expect(() => placeProcess(remote, {})).toThrow(
    "With `api: central(...)` the API runs on the central service, so `stelis start` needs at least one group. The groups are: local, macOs.",
  );
  expect(() => placeProcess(remote, { api: true, groups: ["macOs"] })).toThrow(
    /the API runs on the central service, so `stelis start` takes no --api/,
  );
  expect(() => placeProcess({ ...remote, groups: {} }, { groups: [] })).toThrow(
    /needs at least one group\. List handlers and process managers under `groups`/,
  );
});
