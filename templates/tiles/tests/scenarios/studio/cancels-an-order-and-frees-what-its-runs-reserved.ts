import type { Scenario } from "stelisjs/testing";
import { expect } from "vitest";
import { OtkaziNarudzbu } from "../../../commands/commands.ts";
import { clayId, glossGlazeId } from "../../../seedData.ts";
import type { State } from "../../../ui/studio/state.ts";
import {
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

export default {
  description:
    "cancels an order, stops its unfired runs and frees what they had reserved",
  given: runs,
  when: [OtkaziNarudzbu.create({ narudzbaId: order.narudzbaId })],
  expectUiState: {
    production: {
      narudzbe: { [order.narudzbaId]: { otkazana: expect.any(String) } },
      izrade: { [shape]: { otkazana: expect.any(String) } },
      glaziranja: { [glaze]: { otkazana: expect.any(String) } },
    },
    catalogue: {
      materijali: {
        [clayId]: {
          naStanju: 180,
          uUpotrebi: 0,
          rezervirano: { [shape]: undefined },
        },
        [glossGlazeId]: {
          naStanju: 20,
          uUpotrebi: 0,
          rezervirano: { [glaze]: undefined },
        },
      },
    },
  },
} satisfies Scenario<State>;
