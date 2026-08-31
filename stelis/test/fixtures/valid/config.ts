import { z } from "zod";
import { event, task, type StelisConfig } from "event-stelis";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

const OrderShipFailed = event("OrderShipFailed", z.object({ reason: z.string() }));

const events = { OrderPlaced, OrderShipped };

const shipOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: OrderShipped,
  onFail: OrderShipFailed,
  prompt: ({ input }) => `Ship order ${input.orderId}.`,
});
const cancelOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: OrderShipped,
  onFail: OrderShipFailed,
  prompt: ({ input }) => `Cancel order ${input.orderId}.`,
});

const tasks = { shipOrder, cancelOrder };

export default {
  port: 4321,
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  tasks,
} satisfies StelisConfig;
