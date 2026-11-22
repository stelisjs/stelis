import type { Scenario } from "stelisjs/testing";
import { ZapocniIzradu } from "../../../commands/commands.ts";
import { ovalVrstaId } from "../../../seedData.ts";
import { newOrder, placedOrder } from "../../history.ts";

const order = newOrder();

export default {
  description: "makes a shape run for an order only of that order's tile type",
  given: placedOrder(order),
  when: [
    ZapocniIzradu.create({
      vrstaId: ovalVrstaId,
      komada: 10,
      narudzbaId: order.narudzbaId,
    }),
  ],
  rejected: "Narudzba is for a different vrsta.",
} satisfies Scenario;
