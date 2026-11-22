import type { Scenario } from "stelisjs/testing";
import { PictureIngredients } from "../../commands/commands.ts";
import { IngredientImagesUpdated, RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { egg, recipe } from "../recipe.ts";

const original = "https://example.com/original-egg.jpg";
const tomato = "https://example.com/tomato.jpg";

export default {
  description: "leaves the pictures alone once every ingredient has one",
  given: [
    RecipeSaved.create({ recipeId: crypto.randomUUID(), revision: 1, recipe }),
    IngredientImagesUpdated.create({
      items: [
        { id: "egg", image: original },
        { id: "tomato", image: tomato },
      ],
    }),
  ],
  when: [PictureIngredients.create({ images: [egg] })],
  expectProjection: [
    cookbookProjection,
    { ingredientImages: { egg: original, tomato } },
  ],
} satisfies Scenario;
