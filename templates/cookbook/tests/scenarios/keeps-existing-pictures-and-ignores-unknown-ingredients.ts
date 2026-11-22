import type { Scenario } from "stelisjs/testing";
import { PictureIngredients } from "../../commands/commands.ts";
import { IngredientImagesUpdated, RecipeSaved } from "../../events/events.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { egg, recipe } from "../recipe.ts";

const original = "https://example.com/original-egg.jpg";
const tomato = {
  id: "tomato",
  image: "https://example.com/tomato.jpg",
  source: "https://example.com/tomato-source",
};

export default {
  description:
    "keeps existing pictures and ignores ingredients the cookbook does not have",
  given: [
    RecipeSaved.create({ recipeId: crypto.randomUUID(), revision: 1, recipe }),
    IngredientImagesUpdated.create({ items: [{ id: "egg", image: original }] }),
  ],
  when: [
    PictureIngredients.create({
      images: [egg, tomato, { ...egg, id: "pepper" }],
    }),
  ],
  expectProjection: [
    cookbookProjection,
    {
      ingredientImages: {
        egg: original,
        tomato: tomato.image,
        pepper: undefined,
      },
    },
  ],
} satisfies Scenario;
