import type { Scenario } from "stelisjs/testing";
import { EditRecipe } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { recipe } from "../recipe.ts";

const recipeId = crypto.randomUUID();
const latest = { ...recipe, servings: "4" };

export default {
  description: "applies an edit made against the latest revision",
  given: [
    RecipeSaved.create({ recipeId, revision: 1, recipe }),
    RecipeSaved.create({ recipeId, revision: 2, recipe: latest }),
  ],
  when: [
    EditRecipe.create({
      recipeId,
      expectedRevision: 2,
      recipe: { ...latest, cookTime: "10 min" },
    }),
  ],
  expectProjection: [
    cookbookProjection,
    {
      recipes: [{ revision: 3, recipe: { servings: "4", cookTime: "10 min" } }],
    },
  ],
} satisfies Scenario;
