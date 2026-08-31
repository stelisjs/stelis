import { z } from "zod";
import { event } from "event-stelis";

const OrderPlaced = event(
  "OrderPlaced",
  z.object({ orderId: z.string(), amount: z.number() }),
);

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { OrderPlaced },
};
