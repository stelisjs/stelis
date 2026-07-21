import { z } from "zod";
import { event, task, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));
const Shipped = event("Shipped", z.object({}));
const ShipFailed = event("ShipFailed", z.object({}));
const ShipNeedsInfo = event("ShipNeedsInfo", z.object({}));
const shipOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: Shipped,
  onAsk: ShipNeedsInfo,
  onFail: ShipFailed,
});

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  tasks: { shipOrder, alsoShipOrder: shipOrder },
} satisfies OrchidConfig;
