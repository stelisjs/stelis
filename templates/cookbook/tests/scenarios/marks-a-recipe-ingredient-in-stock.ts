import type { Scenario } from "stelisjs/testing";
import { OpenPantry, SetStock, TurnPage } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import type { State } from "../../ui/cookbook/state.ts";

const eggs = { id: "egg", name: { en: "Eggs" } };

export default {
  description: "marks a recipe's ingredient as in stock",
  given: [
    RecipeSaved.create({
      recipeId: crypto.randomUUID(),
      revision: 1,
      recipe: {
        title: { en: "Tomato eggs" },
        section: "Breakfast",
        ingredients: [{ ...eggs, amount: "2" }],
        steps: [{ en: "Cook the eggs." }],
      },
    }),
  ],
  when: [
    TurnPage.create({ page: 2 }),
    OpenPantry.create({ tab: "recipe" }),
    SetStock.create({
      item: { ...eggs, quantity: "", stock: "plenty", location: "pantry" },
    }),
  ],
  expectUiState: {
    pendingStock: [],
    failedStock: [],
    book: { pantry: [{ id: "egg", stock: "plenty", location: "pantry" }] },
  },
} satisfies Scenario<State>;
