import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { event } from "../../event-store/event.js";
import { task } from "../../tasks/task.js";
import { ConfigError, DEFAULT_PORT, loadConfig } from "../../index.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../../../test/fixtures");
const fixture = (name: string) => resolve(fixtures, name);

describe("loadConfig", () => {
  test("loads and validates a valid config on Node 24", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()].sort()).toEqual([
      "OrderPlaced",
      "OrderShipped",
    ]);
  });

  test("loads a plain config.js", async () => {
    const loaded = await loadConfig(fixture("valid-js"));

    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()]).toEqual(["OrderPlaced"]);
  });

  test("defaults missing tasks, pipelines and feeders", async () => {
    const loaded = await loadConfig(fixture("defaults"));

    expect(loaded.config.tasks).toEqual({});
    expect(loaded.config.pipelines).toEqual([]);
    expect(loaded.config.feeders).toEqual([]);
    expect(loaded.config.port).toBe(DEFAULT_PORT);
  });

  test("keeps a declared port", async () => {
    expect((await loadConfig(fixture("valid"))).config.port).toBe(4321);
  });

  // Otherwise the failure is a raw ERR_SOCKET_BAD_PORT from the listen call,
  // long after the loader has promised the config is good.
  test("rejects a port outside the valid range", async () => {
    await expect(loadConfig(fixture("bad-port"))).rejects.toThrow(
      /port: "port" must be a whole number between 0 and 65535/,
    );
  });

  test("maps task keys to their type names", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.taskTypeOf(loaded.config.tasks.shipOrder)).toBe("shipOrder");
    expect(loaded.taskTypeOf(loaded.config.tasks.cancelOrder)).toBe("cancelOrder");

    const unregistered = task({
      input: z.object({}),
      prompt: () => "unregistered",
      onSuccess: event("Unregistered", z.object({})),
      onFail: event("UnregisteredFail", z.object({})),
    });
    expect(loaded.taskTypeOf(unregistered)).toBeUndefined();
  });

  test("rejects a feeder that did not come from defineFeeder", async () => {
    await expect(loadConfig(fixture("bad-feeder"))).rejects.toThrow(
      /feeders\.0: each entry in "feeders" must be a `defineFeeder/,
    );
  });

  test("rejects a missing default export", async () => {
    await expect(loadConfig(fixture("no-default"))).rejects.toThrow(
      /default export/,
    );
  });

  // A launch entry's name is how its terminal is addressed, so two entries must
  // not share one — the same rule duplicate feeder names get.
  test("rejects duplicate launch entry names", async () => {
    await expect(loadConfig(fixture("duplicate-launch"))).rejects.toThrow(
      /duplicate launch entry name "worker"/,
    );
  });

  // The rewrite into one shell string is mechanical, so the error performs it.
  test("rejects a launch entry with args or env, folded into one command string", async () => {
    await expect(loadConfig(fixture("legacy-launch"))).rejects.toThrow(
      /"args" and "env" are gone/,
    );
    await expect(loadConfig(fixture("legacy-launch"))).rejects.toThrow(
      /command: "NODE_OPTIONS='--max-old-space-size=4096 --enable-source-maps' pnpm tsc --watch"/,
    );
  });

  test("rejects duplicate event names", async () => {
    await expect(loadConfig(fixture("duplicate-events"))).rejects.toThrow(
      /[Dd]uplicate event name/,
    );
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

  test("rejects a config missing the required db field", async () => {
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("missing-db"))).rejects.toThrow(/"db"/);
  });

  test("rejects two task keys sharing the same definition", async () => {
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("duplicate-task"))).rejects.toThrow(
      /shipOrder.*alsoShipOrder|alsoShipOrder.*shipOrder/,
    );
  });

  test("rejects a task key in the reserved namespace", async () => {
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(
      ConfigError,
    );
    await expect(loadConfig(fixture("reserved-task"))).rejects.toThrow(
      /orchid\.ask.*reserved|reserved.*orchid\.ask/,
    );
  });
});
