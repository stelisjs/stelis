import { z } from "zod";
import {
  local,
  command,
  defineHandler,
  event,
  query,
  type StelisConfig,
  channelHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
} from "stelisjs";
import { defineReadModel } from "stelisjs/read-model/sqlite";

const OrderPlaced = event("OrderPlaced", z.object({ id: z.string() }));
const PlaceOrder = command("PlaceOrder", z.object({ id: z.string() }));
const ListOrders = query("ListOrders", z.object({}), {
  result: z.object({ ids: z.array(z.string()) }),
});

const orders = defineReadModel({
  file: process.env.ORDERS_DB ?? "data/orders.db",
  events: [OrderPlaced],
  schema: "create table orders (id text primary key)",
  apply(event, db) {
    if (OrderPlaced.is(event)) {
      db.query("insert into orders (id) values (?)", [event.payload.id]);
    }
  },
});

export default {
  api: local({
    db: process.env.STELIS_DB,
    port: Number(process.env.STELIS_PORT ?? 0),
  }),
  seedData: [OrderPlaced.create({ id: "seeded" })],
  events: { OrderPlaced },
  commands: { PlaceOrder, ListOrders },
  readModels: { orders },
  handlers: [
    ...channelHandlers,
    executeCliCommandHandler,
    readSessionTitleHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    defineHandler({
      trigger: PlaceOrder,
      handler: async ({ payload }, { emit }) => {
        await emit(OrderPlaced.create(payload));
      },
    }),
    defineHandler({
      trigger: ListOrders,
      handler: async (_query, { readModel }) => {
        const db = await readModel(orders);
        const rows = db.query<{ id: string }>(
          "select id from orders order by id",
        );
        return { ids: rows.map((row) => row.id) };
      },
    }),
  ],
} satisfies StelisConfig;
