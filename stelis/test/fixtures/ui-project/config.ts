import { z } from "zod";
import { event, type StelisConfig } from "stelisjs";

const ItemAdded = event("ItemAdded", z.object({ name: z.string() }));

export default {
  port: Number(process.env.STELIS_PORT ?? 0),
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events: { ItemAdded },
  ui: [
    { port: 0, entrypoint: "./ui/items" },
    { port: 0, entrypoint: "demo-ui" },
    { port: 0, entrypoint: "./ui/gone" },
  ],
} satisfies StelisConfig;
