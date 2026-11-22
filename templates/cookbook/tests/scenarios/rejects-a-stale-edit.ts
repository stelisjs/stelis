import type { Scenario } from "stelisjs/testing";
import { EditRecipe } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { recipe } from "../recipe.ts";

const recipeId = crypto.randomUUID();

export default {
  description: "rejects an edit made against an older revision",
  given: [
    RecipeSaved.create({ recipeId, revision: 1, recipe }),
    RecipeSaved.create({
      recipeId,
      revision: 2,
      recipe: { ...recipe, servings: "4" },
    }),
  ],
  when: [
    EditRecipe.create({
      recipeId,
      expectedRevision: 1,
      recipe: { ...recipe, cookTime: "10 min" },
    }),
  ],
  rejected:
    "The recipe changed. Read the cookbook again and apply the edit to the latest recipe.",
  expectProjection: [
    cookbookProjection,
    {
      recipes: [
        { revision: 2, recipe: { servings: "4", cookTime: undefined } },
      ],
    },
  ],
} satisfies Scenario;
