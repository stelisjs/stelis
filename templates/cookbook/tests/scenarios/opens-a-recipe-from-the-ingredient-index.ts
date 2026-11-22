import type { Scenario } from "stelisjs/testing";
import {
  OpenPantry,
  OpenRecipe,
  SearchIngredients,
} from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import type { State } from "../../ui/cookbook/state.ts";

export default {
  description: "opens a recipe from the ingredient index",
  given: [
    RecipeSaved.create({
      recipeId: crypto.randomUUID(),
      revision: 1,
      recipe: {
        title: { en: "Tomato eggs" },
        section: "Breakfast",
        ingredients: [
          { id: "egg", name: { en: "Eggs" }, amount: "2" },
          { id: "tomato", name: { en: "Tomatoes" }, amount: "3" },
        ],
        steps: [{ en: "Cook the eggs with the tomatoes." }],
      },
    }),
  ],
  when: [
    OpenPantry.create({ tab: "index" }),
    SearchIngredients.create({ query: "tom" }),
    OpenRecipe.create({ page: 2 }),
  ],
  expectUiState: {
    page: 2,
    panel: undefined,
    pantryTab: "index",
    search: "tom",
  },
} satisfies Scenario<State>;
