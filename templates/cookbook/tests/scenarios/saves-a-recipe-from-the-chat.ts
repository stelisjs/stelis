import type { Scenario } from "stelisjs/testing";
import { AddRecipe } from "../../commands/commands.ts";
import { cookbookProjection } from "../../events/projection.ts";
import { recipe } from "../recipe.ts";

export default {
  description: "saves the recipe the chat agent supplies",
  when: [AddRecipe.create({ recipe })],
  expectProjection: [
    cookbookProjection,
    { recipes: [{ revision: 1, recipe }] },
  ],
} satisfies Scenario;
