import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, test } from "vitest";
import { z } from "zod";
import { event } from "../../src/event.js";
import { task } from "../../src/task.js";
import { ConfigError, loadConfig, DEFAULT_PORT } from "../../src/index.js";

const fixtures = resolve(dirname(fileURLToPath(import.meta.url)), "../fixtures");
const fixture = (name: string) => resolve(fixtures, name);

describe("loadConfig", () => {
  test("loads and validates a valid config on Node 24", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.config.port).toBe(4321);
    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()].sort()).toEqual([
      "OrderPlaced",
      "OrderShipped",
    ]);
  });

  test("loads a plain config.js", async () => {
    const loaded = await loadConfig(fixture("valid-js"));

    expect(loaded.config.port).toBe(4321);
    expect(loaded.config.db).toContain("postgres://");
    expect([...loaded.events.keys()]).toEqual(["OrderPlaced"]);
  });

  test("defaults missing arrays, tasks, and port", async () => {
    const loaded = await loadConfig(fixture("defaults"));

    expect(loaded.config.port).toBe(DEFAULT_PORT);
    expect(loaded.config.tasks).toEqual({});
    expect(loaded.config.pipelines).toEqual([]);
    expect(loaded.config.feeders).toEqual([]);
    expect(loaded.config.ui).toEqual([]);
  });

  test("maps task keys to their type names", async () => {
    const loaded = await loadConfig(fixture("valid"));

    expect(loaded.taskTypeOf(loaded.config.tasks.shipOrder)).toBe("shipOrder");
    expect(loaded.taskTypeOf(loaded.config.tasks.cancelOrder)).toBe("cancelOrder");

    const unregistered = task({
      input: z.object({}),
      onSuccess: event("Unregistered", z.object({})),
      onFail: event("UnregisteredFail", z.object({})),
    });
    expect(loaded.taskTypeOf(unregistered)).toBeUndefined();
  });

  test("rejects a missing default export", async () => {
    await expect(loadConfig(fixture("no-default"))).rejects.toThrow(
      /default export/,
    );
  });

  test("rejects duplicate event names", async () => {
    await expect(loadConfig(fixture("duplicate-events"))).rejects.toThrow(
      /[Dd]uplicate event name/,
    );
  });

  test("rejects colliding UI ports", async () => {
    await expect(loadConfig(fixture("colliding-ui"))).rejects.toThrow(
      /UI port 1235.*collides/,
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
