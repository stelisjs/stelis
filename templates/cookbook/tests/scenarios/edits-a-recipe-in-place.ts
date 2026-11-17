import type { Scenario } from "stelisjs/testing";
import { EditRecipe } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { recipe } from "../recipe.ts";

const recipeId = crypto.randomUUID();

export default {
  description: "edits a recipe in place",
  given: [RecipeSaved.create({ recipeId, revision: 1, recipe })],
  when: [
    EditRecipe.create({
      recipeId,
      expectedRevision: 1,
      recipe: { ...recipe, servings: "2" },
    }),
  ],
  expectProjection: [
    cookbookProjection,
    { recipes: [{ recipeId, revision: 2, recipe: { servings: "2" } }] },
  ],
} satisfies Scenario;
