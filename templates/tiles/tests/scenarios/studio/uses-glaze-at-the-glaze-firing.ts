import type { Scenario } from "stelisjs/testing";
import { IspeciGlazuru } from "../../../commands/commands.ts";
import { catalogue } from "../../../projections/catalogue.ts";
import { glossGlazeId } from "../../../seedData.ts";
import { bisque, glazeRun, newOrder, placedOrder } from "../../history.ts";

const order = newOrder();
const serijaId = crypto.randomUUID();

export default {
  description: "uses the glaze at the glaze firing",
  given: [
    ...placedOrder(order),
    ...bisque(crypto.randomUUID(), 100, 95),
    ...glazeRun(serijaId, order.narudzbaId, 95, "sprej"),
  ],
  when: [IspeciGlazuru.create({ serijaId, ispravnih: 90, skartiranih: 5 })],
  expectProjection: [
    catalogue,
    { materijali: { [glossGlazeId]: { naStanju: 15.25, uUpotrebi: 0 } } },
  ],
} satisfies Scenario;
