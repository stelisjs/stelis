import { z } from "zod";
import { event, type StelisConfig } from "event-stelis";

const Placed = event("OrderPlaced", z.object({ orderId: z.string() }));
const PlacedAgain = event("OrderPlaced", z.object({ id: z.string() }));

export default {
  db: "postgres://stelis:stelis@localhost:5432/stelis",
  events: { Placed, PlacedAgain },
} satisfies StelisConfig;
