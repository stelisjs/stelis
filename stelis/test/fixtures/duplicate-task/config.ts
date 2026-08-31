import { z } from "zod";
import { event, task, type StelisConfig } from "event-stelis";

const Ping = event("Ping", z.object({ at: z.number() }));
const Shipped = event("Shipped", z.object({}));
const ShipFailed = event("ShipFailed", z.object({}));
const shipOrder = task({
  input: z.object({ orderId: z.string() }),
  onSuccess: Shipped,
  onFail: ShipFailed,
  prompt: ({ input }) => `Ship order ${input.orderId}.`,
});

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Ping },
  tasks: { shipOrder, alsoShipOrder: shipOrder },
} satisfies StelisConfig;
