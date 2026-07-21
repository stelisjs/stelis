import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Ping = event("Ping", z.object({ at: z.number() }));
const shipOrder = { input: z.object({ orderId: z.string() }) };

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Ping },
  tasks: { shipOrder, alsoShipOrder: shipOrder },
} satisfies OrchidConfig;
