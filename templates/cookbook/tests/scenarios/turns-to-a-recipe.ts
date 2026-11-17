import type { Scenario } from "stelisjs/testing";
import { TurnPage } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import type { State } from "../../ui/cookbook/state.ts";

const recipeId = crypto.randomUUID();

export default {
  description: "turns from the cover to a recipe",
  given: [
    RecipeSaved.create({
      recipeId,
      revision: 1,
      recipe: {
        title: { en: "Tomato eggs" },
        section: "Breakfast",
        ingredients: [{ id: "egg", name: { en: "Eggs" }, amount: "2" }],
        steps: [{ en: "Cook the eggs." }],
      },
    }),
  ],
  when: [TurnPage.create({ page: 1 }), TurnPage.create({ page: 2 })],
  expectUiState: { page: 2, book: { recipes: [{ recipeId, revision: 1 }] } },
} satisfies Scenario<State>;
