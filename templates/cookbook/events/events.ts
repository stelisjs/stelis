import { event } from "stelisjs/events";
import { z } from "zod";
import { IngredientId, Language, PantryItem, Recipe } from "./schema.ts";

export const RecipeSaved = event(
  "RecipeSaved",
  z.object({
    recipeId: z.string().uuid(),
    revision: z.number().int().positive(),
    recipe: Recipe,
  }),
);
export const PantryUpdated = event(
  "PantryUpdated",
  z.object({ items: z.array(PantryItem).min(1) }),
);
export const LanguageChanged = event("LanguageChanged", z.object({ language: Language }));
export const IngredientImagesUpdated = event(
  "IngredientImagesUpdated",
  z.object({
    items: z.array(z.object({ id: IngredientId, image: z.url().regex(/^https?:\/\//) })).min(1),
  }),
);
