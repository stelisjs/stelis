import type { Scenario } from "stelisjs/testing";
import { PictureIngredients } from "../../commands/commands.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { egg } from "../recipe.ts";

export default {
  description: "ignores pictures for ingredients the cookbook does not have",
  when: [PictureIngredients.create({ images: [egg] })],
  expectProjection: [
    cookbookProjection,
    { ingredientImages: { egg: undefined } },
  ],
} satisfies Scenario;
