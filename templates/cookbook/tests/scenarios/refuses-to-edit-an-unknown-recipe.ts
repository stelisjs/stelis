import type { Scenario } from "stelisjs/testing";
import { EditRecipe } from "../../commands/commands.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { recipe } from "../recipe.ts";

export default {
  description: "refuses to edit a recipe the cookbook does not have",
  when: [
    EditRecipe.create({
      recipeId: crypto.randomUUID(),
      expectedRevision: 1,
      recipe,
    }),
  ],
  rejected: "Recipe not found. Read the cookbook again.",
  expectProjection: [cookbookProjection, { recipes: [] }],
} satisfies Scenario;
