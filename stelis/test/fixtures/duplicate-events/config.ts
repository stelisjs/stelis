import { z } from "zod";
import { local, event, type StelisConfig } from "stelisjs";

const Placed = event("OrderPlaced", z.object({ orderId: z.string() }));
const PlacedAgain = event("OrderPlaced", z.object({ id: z.string() }));

export default {
  api: local({ db: "postgres://stelis:stelis@localhost:5432/stelis" }),
  events: { Placed, PlacedAgain },
} satisfies StelisConfig;
