import { z } from "zod";
import { local, event, type StelisConfig } from "stelisjs";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

const OrderShipped = event(
  "OrderShipped",
  z.object({ orderId: z.string(), carrier: z.string() }),
);

const events = { OrderPlaced, OrderShipped };

export default {
  api: local({
    db: "postgres://stelis:stelis@localhost:5432/stelis",
    port: 4321,
  }),
  events,
} satisfies StelisConfig;
