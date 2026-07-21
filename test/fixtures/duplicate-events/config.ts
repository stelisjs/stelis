import { z } from "zod";
import { event, type OrchidConfig } from "event-orchid";

const Placed = event("OrderPlaced", z.object({ orderId: z.string() }));
const PlacedAgain = event("OrderPlaced", z.object({ id: z.string() }));

export default {
  db: "postgres://orchid:orchid@localhost:5432/orchid",
  events: { Placed, PlacedAgain },
} satisfies OrchidConfig;
