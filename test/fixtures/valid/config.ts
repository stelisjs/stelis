import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

const events = { OrderPlaced, OrderShipped };

const shipOrder = { input: z.object({ orderId: z.string() }) };
const cancelOrder = { input: z.object({ orderId: z.string() }) };

const tasks = { shipOrder, cancelOrder };

export default {
  port: 4321,
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events,
  tasks,
  ui: [
    { port: 1235, entrypoint: "event-orchid/dashboard" },
    { port: 1236, entrypoint: "./ui/orders" },
  ],
} satisfies OrchidConfig;
