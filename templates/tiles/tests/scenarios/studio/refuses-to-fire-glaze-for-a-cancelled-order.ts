import type { Scenario } from "stelisjs/testing";
import { IspeciGlazuru } from "../../../commands/commands.ts";
import { NarudzbaOtkazana, ZalihaOslobodena } from "../../../events/events.ts";
import { clayId, glossGlazeId } from "../../../seedData.ts";
import {
  at,
  bisque,
  glazeRun,
  newOrder,
  placedOrder,
  shapeRun,
} from "../../history.ts";

const order = newOrder();
const shape = crypto.randomUUID();
const glaze = crypto.randomUUID();
const runs = [
  ...placedOrder(order),
  ...bisque(crypto.randomUUID(), 100, 95),
  ...shapeRun(shape, 50, order.narudzbaId),
  ...glazeRun(glaze, order.narudzbaId, 95, "sprej"),
];
const cancelled = [
  ...runs,
  NarudzbaOtkazana.create({ narudzbaId: order.narudzbaId, timestamp: at }),
  ZalihaOslobodena.create({
    materijalId: clayId,
    kolicina: 30,
    serijaId: shape,
  }),
  ZalihaOslobodena.create({
    materijalId: glossGlazeId,
    kolicina: 4.75,
    serijaId: glaze,
  }),
];

export default {
  description: "refuses to fire the glaze of a cancelled order",
  given: cancelled,
  when: [
    IspeciGlazuru.create({ serijaId: glaze, ispravnih: 95, skartiranih: 0 }),
  ],
  rejected: "Serija has been cancelled.",
} satisfies Scenario;
