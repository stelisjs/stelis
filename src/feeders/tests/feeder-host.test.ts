import { describe, expect, test } from "vitest";
import { MemoryStore } from "../../../test/helpers/memory-store.js";
import { EventLog } from "../../event-store/event-log.js";
import { buildEventRegistry } from "../../event-store/event.js";
import { FeederCrashed, orchidEvents } from "../../orchidEvents.js";
import { defineFeeder, type FeederContext } from "../feeder.js";
import { FeederHost, type FeederCrash } from "../feeder-host.js";

// Short enough that a backoff sequence runs inside a test, long enough that the
// order of the restarts is still the delay's doing.
const backoff = { firstMs: 5, maxMs: 20, healthyMs: 10_000 };

// The host never touches the context in these tests; only the feeders do.
const context = (_name: unknown, signal: AbortSignal): FeederContext => ({
  emit: () => Promise.reject(new Error("not used")),
  events: { read: async function* () {} },
  signal,
});

const until = async (done: () => boolean): Promise<void> => {
  const deadline = Date.now() + 2_000;
  while (!done()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 1));
  }
};

describe("FeederHost", () => {
  // Announced through the same append `orchid start` wires up, so the crash event
  // is validated against the system registry here rather than in production.
  test("restarts a crashing feeder with a doubling delay, capped", async () => {
    const log = new EventLog({
      store: new MemoryStore(),
      registry: buildEventRegistry(orchidEvents),
    });
    let attempts = 0;
    const flaky = defineFeeder({
      name: "flaky",
      start: async () => {
        attempts++;
        if (attempts <= 4) throw new Error(`attempt ${attempts}`);
      },
    });

    const host = new FeederHost({
      feeders: [flaky],
      context: (feeder, signal) => context(feeder, signal),
      onCrash: async (crash) => {
        await log.append(FeederCrashed.create(crash), { origin: "server" });
      },
      backoff,
    });
    const startedAt = Date.now();
    host.start();
    await until(() => attempts === 5);
    const elapsed = Date.now() - startedAt;
    await host.stop();

    const crashes: FeederCrash[] = [];
    for await (const event of log.read()) {
      expect(event.type).toBe(FeederCrashed.name);
      crashes.push(event.payload as FeederCrash);
    }

    expect(crashes.map((crash) => crash.restartInMs)).toEqual([5, 10, 20, 20]);
    expect(crashes.map((crash) => crash.error)).toEqual([
      "attempt 1",
      "attempt 2",
      "attempt 3",
      "attempt 4",
    ]);
    expect(crashes.every((crash) => crash.name === "flaky")).toBe(true);
    // The delays were waited out, not just reported.
    expect(elapsed).toBeGreaterThanOrEqual(55);
    // The fifth attempt returned, so nothing restarted it again.
    expect(attempts).toBe(5);
    expect(host.snapshot()).toEqual([
      {
        name: "flaky",
        status: "stopped",
        crashes: 4,
        lastError: "attempt 4",
        restartInMs: undefined,
      },
    ]);
  });

  test("starts the sequence over after a feeder has run healthily", async () => {
    const crashes: FeederCrash[] = [];
    let attempts = 0;
    const slowFailure = defineFeeder({
      name: "slowFailure",
      start: async () => {
        attempts++;
        if (attempts === 2) await new Promise((resolve) => setTimeout(resolve, 15));
        if (attempts <= 2) throw new Error("down again");
      },
    });

    const host = new FeederHost({
      feeders: [slowFailure],
      context,
      onCrash: (crash) => void crashes.push(crash),
      backoff: { ...backoff, healthyMs: 10 },
    });
    host.start();
    await until(() => attempts === 3);
    await host.stop();

    expect(crashes.map((crash) => crash.restartInMs)).toEqual([5, 5]);
  });

  // The health surface the dashboard reads while a feeder is between attempts.
  test("reports a feeder waiting out its backoff", async () => {
    let attempts = 0;
    const flaky = defineFeeder({
      name: "flaky",
      start: () => {
        attempts++;
        if (attempts === 1) throw new Error("boom");
      },
    });

    const host = new FeederHost({
      feeders: [flaky],
      context,
      backoff: { ...backoff, firstMs: 200 },
    });
    host.start();
    await until(() => host.snapshot()[0]!.status === "restarting");

    expect(host.snapshot()).toEqual([
      { name: "flaky", status: "restarting", crashes: 1, lastError: "boom", restartInMs: 200 },
    ]);

    await host.stop();
  });

  test("aborts a well-behaved feeder's signal on stop", async () => {
    let aborted = false;
    const looping = defineFeeder({
      name: "looping",
      start: ({ signal }) =>
        new Promise<void>((resolve) => {
          signal.addEventListener("abort", () => {
            aborted = true;
            resolve();
          });
        }),
    });

    const host = new FeederHost({ feeders: [looping], context, backoff });
    host.start();
    await until(() => host.snapshot()[0]!.status === "running");
    await host.stop();

    expect(aborted).toBe(true);
    expect(host.snapshot()[0]!.status).toBe("stopped");
  });

  test("does not restart a feeder crashing while the host is stopping", async () => {
    let attempts = 0;
    const failsOnAbort = defineFeeder({
      name: "failsOnAbort",
      start: ({ signal }) => {
        attempts++;
        return new Promise<void>((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("interrupted")));
        });
      },
    });

    const host = new FeederHost({ feeders: [failsOnAbort], context, backoff });
    host.start();
    await until(() => host.snapshot()[0]!.status === "running");
    await host.stop();

    expect(attempts).toBe(1);
    expect(host.snapshot()).toEqual([
      { name: "failsOnAbort", status: "stopped", crashes: 0, restartInMs: undefined },
    ]);
  });

  // A feeder's own signal is aborted when its attempt ends, so what a crashed run
  // left running stops before the restart adds more of it.
  test("aborts the crashed attempt's signal before restarting", async () => {
    const signals: AbortSignal[] = [];
    let attempts = 0;
    const leaky = defineFeeder({
      name: "leaky",
      start: ({ signal }) => {
        signals.push(signal);
        attempts++;
        if (attempts === 1) throw new Error("boom");
      },
    });

    const host = new FeederHost({ feeders: [leaky], context, backoff });
    host.start();
    await until(() => attempts === 2);
    await host.stop();

    expect(signals[0]!.aborted).toBe(true);
  });

  test("records a crash the bus rejected as a warning and restarts anyway", async () => {
    const warnings: string[] = [];
    let attempts = 0;
    const flaky = defineFeeder({
      name: "flaky",
      start: () => {
        attempts++;
        if (attempts === 1) throw new Error("boom");
      },
    });

    const host = new FeederHost({
      feeders: [flaky],
      context,
      onCrash: () => Promise.reject(new Error("log is down")),
      warn: (message) => void warnings.push(message),
      backoff,
    });
    host.start();
    await until(() => attempts === 2);
    await host.stop();

    expect(warnings.some((message) => message.includes("log is down"))).toBe(true);
  });

  test("refuses two feeders of the same name", () => {
    const one = defineFeeder({ name: "same", start: () => {} });
    const two = defineFeeder({ name: "same", start: () => {} });

    expect(() => new FeederHost({ feeders: [one, two], context })).toThrow(
      /Duplicate feeder name: "same"/,
    );
  });
});
