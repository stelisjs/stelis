import type { Scenario } from "stelisjs/testing";
import { ZapocniGlaziranje } from "../../../commands/commands.ts";
import { bisque, newOrder, placedOrder } from "../../history.ts";

const order = newOrder();

export default {
  description: "glazes only the bisque on the shelf",
  given: [...placedOrder(order), ...bisque(crypto.randomUUID(), 100, 95)],
  when: [
    ZapocniGlaziranje.create({
      narudzbaId: order.narudzbaId,
      komada: 100,
      tehnika: "sprej",
    }),
  ],
  rejected: "Only 95 pieces of biskvit are on the shelf.",
} satisfies Scenario;
