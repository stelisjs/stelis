import { afterAll, expect, test, vi } from "vite-plus/test";
import { Pool } from "pg";
import { PostgresSignals } from "../signals.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

afterAll(async () => {
  await pool.end();
});

test("messages reach another process's subscriber in order, long ones whole", async () => {
  const schema = `test_signals_${process.pid}`;
  const sender = new PostgresSignals(pool, { schema });
  const receiver = new PostgresSignals(pool, { schema });
  const received: unknown[] = [];
  receiver.subscribe("stelis_test", (message) => received.push(message));
  try {
    await vi.waitFor(async () => {
      await sender.publish("stelis_test", { ping: true });
      expect(received.length).toBeGreaterThan(0);
    });
    received.length = 0;
    const long = "\u001b[31mé".repeat(5_000);
    await sender.publish("stelis_test", { n: 1 });
    await sender.publish("stelis_test", { n: 2, long });
    await sender.publish("stelis_test", { n: 3 });

    await vi.waitFor(() => expect(received).toHaveLength(3));
    expect(received).toEqual([{ n: 1 }, { n: 2, long }, { n: 3 }]);
  } finally {
    await sender.close();
    await receiver.close();
  }
});
