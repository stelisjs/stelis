import { z } from "zod";
import { event } from "event-orchid";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { OrderPlaced },
};
