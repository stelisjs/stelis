import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test } from "vite-plus/test";
import { z } from "zod";
import { NodeSqlite } from "../../../adapters/sqlite/node-sqlite.js";
import { SqliteReadModelDatabase } from "../../../adapters/sqlite/read-model-database.js";
import { defineReadModel } from "../../../read-model/sqlite.js";
import { MemoryStore } from "../../../testing/memory-store.js";
import { buildEventRegistry, event } from "../definitions/event.js";
import type { ReadModel } from "../definitions/read-model.js";
import { EventLog } from "../services/event-log.js";
import { ReadModels } from "../services/read-models.js";

const OrderPlaced = event("OrderPlaced", z.object({ id: z.string() }));
const OrderShipped = event("OrderShipped", z.object({ id: z.string() }));

let dir: string;
let running: ReadModels[];

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "stelis-read-models-"));
  running = [];
});

afterEach(async () => {
  await Promise.all(running.map((models) => models.stop()));
  rmSync(dir, { recursive: true, force: true });
});

function newLog(): EventLog {
  return new EventLog({
    store: new MemoryStore(),
    registry: buildEventRegistry({ OrderPlaced, OrderShipped }),
  });
}

async function place(log: EventLog, ...ids: string[]): Promise<void> {
  for (const id of ids) {
    await log.append(OrderPlaced.create({ id }), { origin: "test" });
  }
}

function ordersModel(applied: string[] = []) {
  return defineReadModel({
    file: "orders.db",
    events: [OrderPlaced, OrderShipped],
    schema: `create table orders (id text primary key, status text not null)`,
    apply(event, db) {
      applied.push((event.payload as { id: string }).id);
      if (OrderPlaced.is(event)) {
        db.query("insert into orders (id, status) values (?, 'placed')", [
          event.payload.id,
        ]);
      }
      if (OrderShipped.is(event)) {
        db.query("update orders set status = 'shipped' where id = ?", [
          event.payload.id,
        ]);
      }
    },
  });
}

async function start(
  log: EventLog,
  orders: ReadModel,
  options: { runs?: () => boolean; warn?: (message: string) => void } = {},
): Promise<ReadModels> {
  const models = new ReadModels({
    log,
    readModels: { orders },
    open: () =>
      new SqliteReadModelDatabase(new NodeSqlite(join(dir, "orders.db"))),
    ...options,
  });
  running.push(models);
  await models.start();
  return models;
}

async function rows(models: ReadModels, orders: ReadModel) {
  const db = await models.read(orders);
  return db.query("select id, status from orders order by id");
}

test("a read model applies the log on start and follows the events appended after", async () => {
  const log = newLog();
  const orders = ordersModel();
  await place(log, "a", "b");
  const models = await start(log, orders);

  expect(await rows(models, orders)).toEqual([
    { id: "a", status: "placed" },
    { id: "b", status: "placed" },
  ]);

  await log.append(OrderShipped.create({ id: "a" }), { origin: "test" });
  await models.settled();
  expect(await rows(models, orders)).toEqual([
    { id: "a", status: "shipped" },
    { id: "b", status: "placed" },
  ]);
});

test("after a restart a read model applies only the events after its saved position", async () => {
  const log = newLog();
  await place(log, "a", "b");
  await (await start(log, ordersModel())).stop();
  await place(log, "c");

  const applied: string[] = [];
  const orders = ordersModel(applied);
  const models = await start(log, orders);

  expect(applied).toEqual(["c"]);
  expect(await rows(models, orders)).toHaveLength(3);
});

test("a read model whose apply changed drops its tables and applies the log from the start", async () => {
  const log = newLog();
  await place(log, "a", "b");
  await (await start(log, ordersModel())).stop();
  const leftover = new NodeSqlite(join(dir, "orders.db"));
  leftover.query("create table leftover (id text)");
  leftover.close();

  const applied: string[] = [];
  const orders = defineReadModel({
    ...ordersModel(),
    apply(event, db) {
      applied.push((event.payload as { id: string }).id);
      db.query("insert into orders (id, status) values (?, 'new')", [
        (event.payload as { id: string }).id,
      ]);
    },
  });
  const models = await start(log, orders);

  expect(applied).toEqual(["a", "b"]);
  expect(await rows(models, orders)).toEqual([
    { id: "a", status: "new" },
    { id: "b", status: "new" },
  ]);
  expect(
    (await models.read(orders)).query(
      "select name from sqlite_schema where name = 'leftover'",
    ),
  ).toEqual([]);
});

test("a read model saved against another log is rebuilt from this one", async () => {
  const before = newLog();
  await place(before, "a", "b");
  await (await start(before, ordersModel())).stop();

  const after = newLog();
  await place(after, "x", "y");
  const orders = ordersModel();
  const models = await start(after, orders);

  expect(await rows(models, orders)).toEqual([
    { id: "x", status: "placed" },
    { id: "y", status: "placed" },
  ]);
});

test("an apply that throws saves nothing from its batch, and reads throw its error until a fixed apply rebuilds", async () => {
  const log = newLog();
  await place(log, "a", "bad", "c");
  const warnings: string[] = [];
  const broken = defineReadModel({
    ...ordersModel(),
    apply(event, db) {
      const { id } = event.payload as { id: string };
      if (id === "bad") {
        throw new Error("cannot place bad");
      }
      db.query("insert into orders (id, status) values (?, 'placed')", [id]);
    },
  });
  const stopped = await start(log, broken, {
    warn: (message) => warnings.push(message),
  });

  await expect(stopped.read(broken)).rejects.toThrow("cannot place bad");
  expect(warnings).toEqual([
    'Read model "orders" stopped at the "OrderPlaced" event at position 2: cannot place bad',
  ]);
  await stopped.stop();
  const saved = new NodeSqlite(join(dir, "orders.db"));
  expect(saved.query("select id from orders")).toEqual([]);
  saved.close();

  const fixed = ordersModel();
  const models = await start(log, fixed);
  expect(await rows(models, fixed)).toHaveLength(3);
});

test("a query reads the read model's tables but cannot change them", async () => {
  const log = newLog();
  await place(log, "a");
  const orders = ordersModel();
  const models = await start(log, orders);
  const db = await models.read(orders);

  expect(() =>
    db.query("insert into orders (id, status) values ('z', 'placed')"),
  ).toThrow(/readonly|query_only|attempt to write/i);

  await place(log, "b");
  await models.settled();
  expect(await rows(models, orders)).toHaveLength(2);
});

test("reading a read model this process does not run throws which one and where it runs", async () => {
  const orders = ordersModel();
  const models = await start(newLog(), orders, { runs: () => false });

  await expect(models.read(orders)).rejects.toThrow(
    'Read model "orders" does not run on this process.',
  );
  await expect(models.read(ordersModel())).rejects.toThrow(
    "The read model is not in `readModels`.",
  );
});

test("defineReadModel names each field it cannot take", () => {
  expect(() =>
    defineReadModel({
      file: "orders.db",
      events: [],
      schema: " ",
      apply: "insert" as never,
    }),
  ).toThrow(
    'Read model "orders.db" is invalid:\n' +
      "✖ must list at least one event\n  → at events\n" +
      "✖ must not be empty\n  → at schema\n" +
      "✖ must be a function\n  → at apply",
  );
});
