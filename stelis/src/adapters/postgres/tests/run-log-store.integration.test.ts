import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  test,
} from "vite-plus/test";
import { Pool } from "pg";
import { RunLogStore } from "../run-log-store.js";
import { runLogStoreContract } from "../../../core/runs/tests/run-log-store-contract.js";

const connectionString =
  process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis";

const pool = new Pool({ connectionString });

let schema: string;
let store: RunLogStore;
let counter = 0;

beforeEach(async () => {
  schema = `test_tl_${process.pid}_${counter++}`;
  await pool.query(`drop schema if exists "${schema}" cascade`);
  store = new RunLogStore(pool, { schema });
  await store.ensureSchema();
});

afterEach(async () => {
  await pool.query(`drop schema if exists "${schema}" cascade`);
});

afterAll(async () => {
  await pool.end();
});

describe("ensureSchema", () => {
  test("is idempotent", async () => {
    await expect(store.ensureSchema()).resolves.toBeUndefined();
    await expect(store.ensureSchema()).resolves.toBeUndefined();
  });

  test("refuses a schema name that would need quoting", () => {
    expect(
      () => new RunLogStore(pool, { schema: 'x"; drop table events; --' }),
    ).toThrow(/Unsafe SQL identifier/);
  });
});

describe("the run log store contract", () => {
  runLogStoreContract(() => store);
});

test("keeps ids past the safe integer range as exact strings", async () => {
  await pool.query(
    `alter sequence "${schema}".run_logs_id_seq restart with 9007199254740992`,
  );
  await store.append("t1", ["first", "second"]);
  const { entries } = await store.entries();
  expect(entries.map((entry) => entry.id)).toEqual([
    "9007199254740993",
    "9007199254740992",
  ]);
  const older = await store.entries({ before: "9007199254740993" });
  expect(older.entries.map((entry) => entry.chunk)).toEqual(["first"]);
});
