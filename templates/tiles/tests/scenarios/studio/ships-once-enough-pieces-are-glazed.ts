import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { IsporuciNarudzbu } from "../../../commands/commands.ts";
import type { State } from "../../../ui/studio/state.ts";
import { Navigate } from "../../../ui/studio/ui.ts";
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
const second = crypto.randomUUID();

export default {
  description: "ships once enough pieces have come out of the glaze firing",
  given: [
    ...glazedOnce,
    ...glazeRun(second, order.narudzbaId, 13, "kist"),
    ...glazeFired(second, 13, 13),
  ],
  when: [
    Navigate.create({ location: { view: "plan" } }),
    IsporuciNarudzbu.create({ narudzbaId: order.narudzbaId }),
  ],
  expectUiState: {
    production: {
      narudzbe: { [order.narudzbaId]: { isporucena: expect.any(String) } },
    },
  },
} satisfies Scenario<State>;
