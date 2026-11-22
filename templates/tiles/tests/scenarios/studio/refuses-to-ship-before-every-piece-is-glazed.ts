import type { Scenario } from "stelisjs/testing";
import { IsporuciNarudzbu } from "../../../commands/commands.ts";
import {
  bisque,
  glazeFired,
  glazeRun,
  newOrder,
  placedOrder,
} from "../../history.ts";

const order = newOrder();
const first = crypto.randomUUID();
const glazedOnce = [
  ...placedOrder(order),
  ...bisque(crypto.randomUUID(), 300, 280),
  ...glazeRun(first, order.narudzbaId, 253, "kist"),
  ...glazeFired(first, 253, 240),
];

export default {
  description:
    "refuses to ship before enough pieces have come out of the glaze firing",
  given: glazedOnce,
  when: [IsporuciNarudzbu.create({ narudzbaId: order.narudzbaId })],
  rejected: "Only 240 of 253 pieces have come out of the glaze firing.",
} satisfies Scenario;
