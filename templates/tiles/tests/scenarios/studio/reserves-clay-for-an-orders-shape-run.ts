import type { Scenario } from "stelisjs/testing";
import { ZapocniIzradu } from "../../../commands/commands.ts";
import { arabesqueVrstaId, clayId } from "../../../seedData.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";
import { newOrder, placedOrder } from "../../history.ts";

const order = newOrder();

export default {
  description: "reserves clay for an order's shape run on the plan",
  given: placedOrder(order),
  when: [
    Navigate.create({ location: { view: "plan" } }),
    ZapocniIzradu.create({
      vrstaId: arabesqueVrstaId,
      komada: 120,
      narudzbaId: order.narudzbaId,
    }),
  ],
  expectUiState: {
    catalogue: { materijali: { [clayId]: { naStanju: 240, uUpotrebi: 72 } } },
  },
} satisfies Scenario<State>;
