import type { Scenario } from "stelisjs/testing";
import { ZapocniGlaziranje } from "../../../commands/commands.ts";
import { arabesqueVrstaId, glossGlazeId } from "../../../seedData.ts";
import type { State } from "../../../ui/studio/state.ts";
import { bisque, newOrder, placedOrder } from "../../history.ts";

const order = newOrder();

export default {
  description:
    "reserves glaze for a glaze run and takes its bisque off the shelf",
  given: [...placedOrder(order), ...bisque(crypto.randomUUID(), 100, 95)],
  when: [
    ZapocniGlaziranje.create({
      narudzbaId: order.narudzbaId,
      komada: 95,
      tehnika: "sprej",
    }),
  ],
  expectUiState: {
    catalogue: { materijali: { [glossGlazeId]: { uUpotrebi: 4.75 } } },
    production: { biskvit: { [arabesqueVrstaId]: 0 } },
  },
} satisfies Scenario<State>;
