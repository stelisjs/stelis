import { afterAll, expect, test } from "vite-plus/test";
import { Client } from "pg";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const client = new Client({ connectionString });

afterAll(async () => {
  await client.end();
});

test("integration: can connect to Postgres and SELECT 1", async () => {
  await client.connect();
  const result = await client.query<{ one: number }>("SELECT 1 AS one");
  expect(result.rows[0]?.one).toBe(1);
});
