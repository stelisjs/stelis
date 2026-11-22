import type { Scenario } from "stelisjs/testing";
import { PictureIngredients } from "../../commands/commands.ts";
import { RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { egg, recipe } from "../recipe.ts";

export default {
  description: "saves the pictures supplied for a recipe's ingredients",
  given: [
    RecipeSaved.create({ recipeId: crypto.randomUUID(), revision: 1, recipe }),
  ],
  when: [PictureIngredients.create({ images: [egg] })],
  expectProjection: [
    cookbookProjection,
    { ingredientImages: { egg: egg.image } },
  ],
} satisfies Scenario;
