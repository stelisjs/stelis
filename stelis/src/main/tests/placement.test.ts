import { expect, test } from "vite-plus/test";
import { z } from "zod";
import { command } from "../../core/eventsourcing/definitions/command.js";
import { defineHandler } from "../../core/runs/definitions/reaction.js";
import { placeProcess } from "../placement.js";

const Build = command("Build", z.object({}));
const Note = command("Note", z.object({}));
const Plugin = command("plugin.Do", z.object({}));
const build = defineHandler({ trigger: Build, handler: async () => {} });
const note = defineHandler({ trigger: Note, handler: async () => {} });
const plugin = defineHandler({ trigger: Plugin, handler: async () => {} });
const grouped = { handlerGroups: { local: [note], macOs: [build] } };

test("with no arguments a process runs the API and every group", () => {
  const placement = placeProcess(grouped, {});

  expect(placement).toMatchObject({ api: true, groups: ["local", "macOs"], split: false });
  expect([build, note, plugin].every(placement.runsHere)).toBe(true);
});

test("a process with the API and one group runs that group and every handler outside a group", () => {
  const placement = placeProcess(grouped, { api: true, groups: ["local"] });

  expect(placement).toMatchObject({ api: true, groups: ["local"], split: true });
  expect([note, plugin].every(placement.runsHere)).toBe(true);
  expect(placement.runsHere(build)).toBe(false);
});

test("a process without the API runs only its groups", () => {
  const placement = placeProcess(grouped, { groups: ["macOs"] });

  expect(placement).toMatchObject({ api: false, split: true });
  expect(placement.runsHere(build)).toBe(true);
  expect([note, plugin].some(placement.runsHere)).toBe(false);
});

test("a group the config does not name fails and lists the ones it does", () => {
  expect(() => placeProcess(grouped, { groups: ["linux"] })).toThrow(
    'Group "linux" is not in `handlers`. The groups are: local, macOs.',
  );
  expect(() => placeProcess({ handlerGroups: {} }, { groups: ["linux"] })).toThrow(
    /one list, so `stelis start` takes no group/,
  );
});

test("a flat list runs with the API", () => {
  const flat = { handlerGroups: {} };

  expect(placeProcess(flat, {})).toMatchObject({ api: true, split: false });
  expect(placeProcess(flat, {}).runsHere(build)).toBe(true);
  expect(placeProcess(flat, { api: true }).split).toBe(false);
});
