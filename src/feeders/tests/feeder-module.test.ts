import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, test } from "vitest";
import { loadFeeder } from "../feeder-module.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures/feeders");
const fixture = (name: string) => resolve(fixtures, name);

describe("loadFeeder", () => {
  test("takes the default export", async () => {
    expect((await loadFeeder(fixture("default-export.ts"))).name).toBe("byDefault");
  });

  test("takes a single named export", async () => {
    expect((await loadFeeder(fixture("named-export.ts"))).name).toBe("watcher");
  });

  test("refuses a file exporting two feeders", async () => {
    await expect(loadFeeder(fixture("two-feeders.ts"))).rejects.toThrow(
      /exports more than one feeder \(first, second\)/,
    );
  });

  test("refuses a file exporting no feeder", async () => {
    await expect(loadFeeder(fixture("no-feeder.ts"))).rejects.toThrow(/No feeder found/);
  });

  test("reports a path that is not there", async () => {
    await expect(loadFeeder(fixture("nowhere.ts"))).rejects.toThrow(/No feeder file at/);
  });
});
