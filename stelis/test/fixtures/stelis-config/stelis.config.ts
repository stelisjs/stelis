import { z } from "zod";
import { local, event } from "stelisjs";

const OrderShipped = event("OrderShipped", z.object({ orderId: z.string() }));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { OrderShipped },
};
