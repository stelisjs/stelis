// The composability principle, end to end: the same feeder file hosted by a
// spawned `orchid start` and run standalone by `orchid feeder`, against a real
// Postgres. What each run emits is the proof — the contract is the same either way.

import { fileURLToPath } from "node:url";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { Pool } from "pg";
import type { Envelope } from "../../event-store/event.js";
import type { FeederHealth } from "../feeder-host.js";
import {
  killSpawned,
  runCli,
  spawnCli,
  startServer,
  stopCli,
  testDatabase,
  waitForOutput,
  withAdmin,
  type StartedCli,
} from "../../../test/helpers/cli.js";

const project = fileURLToPath(new URL("../../../test/fixtures/feeder-project", import.meta.url));

const { name: testDb, url: testUrl } = testDatabase("feeders_test");

let pool!: Pool;

const startCli = (): Promise<StartedCli> =>
  startServer({ DATABASE_URL: testUrl, ORCHID_PORT: "0" }, project);

async function ticks(port: number): Promise<Envelope<{ n: number }>[]> {
  const response = await fetch(`http://localhost:${port}/api/events?types=Tick`);
  const body = (await response.json()) as { events: Envelope<{ n: number }>[] };
  return body.events;
}

// The feeder emits once per run, so a run is over when one more Tick has landed.
async function waitForTicks(port: number, count: number): Promise<Envelope<{ n: number }>[]> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const seen = await ticks(port);
    if (seen.length >= count) return seen;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error(`Timed out waiting for ${count} Tick(s).`);
}

// The health report as of the moment this feeder has finished its run: the emit
// resolves a step before `start` returns, so a snapshot taken right after the Tick
// can still say `running`.
async function waitForFeeders(port: number): Promise<FeederHealth[]> {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const response = await fetch(`http://localhost:${port}/api/feeders`);
    const { feeders } = (await response.json()) as { feeders: FeederHealth[] };
    if (feeders.every((feeder) => feeder.status !== "running")) return feeders;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  throw new Error("Timed out waiting for the feeders to finish.");
}

beforeAll(async () => {
  await withAdmin(`drop database if exists "${testDb}"`);
  await withAdmin(`create database "${testDb}"`);
  pool = new Pool({ connectionString: testUrl });
});

beforeEach(async () => {
  await pool.query(`drop table if exists "public"."events"`);
});

afterEach(async () => {
  killSpawned();
  await pool.query(`drop table if exists "public"."events"`);
});

afterAll(async () => {
  await pool.end();
  await withAdmin(`drop database if exists "${testDb}" with (force)`);
});

describe("integration: feeders", () => {
  test("a hosted feeder continues its count across a restart", async () => {
    const first = await startCli();
    const [tick] = await waitForTicks(first.port, 1);
    expect(tick!.payload).toEqual({ n: 1 });
    expect(tick!.origin).toBe("feeder:counting");
    expect(first.output()).toContain("feeders          counting");

    await stopCli(first);

    // Nothing carries over but the log, and the feeder rebuilds the count from it.
    const second = await startCli();
    const seen = await waitForTicks(second.port, 2);
    expect(seen.map((event) => event.payload.n)).toEqual([1, 2]);

    expect(await waitForFeeders(second.port)).toEqual([
      { name: "counting", status: "stopped", crashes: 0 },
    ]);
  });

  test("the same file run standalone lands the same event", async () => {
    const server = await startCli();
    await waitForTicks(server.port, 1);

    const run = await runCli(
      ["feeder", "./counting.ts", "--server", `http://localhost:${server.port}`],
      { cwd: project },
    );
    expect(run.code).toBe(0);

    const seen = await waitForTicks(server.port, 2);
    expect(seen.map((event) => event.payload.n)).toEqual([1, 2]);
    // Emitted over HTTP, and still the feeder's own origin.
    expect(seen[1]!.origin).toBe("feeder:counting");
  });

  // Handling the signal at all replaces Node's own termination, so a feeder deaf to
  // its signal must still be interruptible.
  test("a second interrupt ends a standalone feeder that ignores its signal", async () => {
    const server = await startCli();
    const cli = spawnCli(
      ["feeder", "./stubborn.ts", "--server", `http://localhost:${server.port}`],
      { cwd: project },
    );
    await waitForOutput(cli, /feeder stubborn/);

    // The first interrupt only aborts the signal, which this feeder never reads.
    cli.child.kill("SIGINT");
    await new Promise((resolve) => setTimeout(resolve, 200));
    cli.child.kill("SIGINT");

    expect(await cli.exited).toBe(1);
    expect(cli.output()).toContain("Second SIGINT");
  });

  test("a standalone feeder that cannot reach a server exits non-zero", async () => {
    const run = await runCli(
      ["feeder", "./counting.ts", "--server", "http://localhost:1"],
      { cwd: project },
    );

    expect(run.code).toBe(1);
    expect(run.output).toContain("Cannot reach the Orchid server");
  });
});
