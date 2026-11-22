import type { Scenario } from "stelisjs/testing";
import { OpenPantry, SetStock } from "../../commands/commands.ts";
import { PantryUpdated } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";

const milk = {
  id: "milk",
  name: { en: "Milk" },
  quantity: "1 l",
  location: "fridge",
} as const;

export default {
  description: "runs out of an ingredient in the pantry",
  given: [PantryUpdated.create({ items: [{ ...milk, stock: "low" }] })],
  when: [
    OpenPantry.create({ tab: "pantry" }),
    SetStock.create({ item: { ...milk, stock: "out" } }),
  ],
  expectProjection: [
    cookbookProjection,
    { pantry: [{ ...milk, stock: "out" }] },
  ],
} satisfies Scenario;
