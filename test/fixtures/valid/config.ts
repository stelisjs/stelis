import { z } from "zod";
import { event, task, type OrchidConfig } from "event-orchid";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

const OrderShipFailed = event("OrderShipFailed", z.object({ reason: z.string() }));
const OrderShipNeedsInfo = event("OrderShipNeedsInfo", z.object({ question: z.string() }));

const events = { OrderPlaced, OrderShipped };

const shipOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: OrderShipped,
  onAsk: OrderShipNeedsInfo,
  onFail: OrderShipFailed,
});
const cancelOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: OrderShipped,
  onAsk: OrderShipNeedsInfo,
  onFail: OrderShipFailed,
});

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
