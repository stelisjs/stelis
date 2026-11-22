import { defineHandler } from "stelisjs";
import {
  ChangeLanguage,
  ReadCookbook,
  ScanRecipe,
  UpdatePantry,
} from "../commands/commands.ts";
import { LanguageChanged, PantryUpdated } from "../events/events.ts";
import {
  cookbookProjection,
  scanRecipe as compare,
} from "../events/projection.ts";

export const readCookbook = defineHandler({
  trigger: ReadCookbook,
  handler: async (_event, { getState }) => ({
    ...(await getState(cookbookProjection)),
  }),
});
export const updatePantry = defineHandler({
  trigger: UpdatePantry,
  handler: async ({ payload }, { emit }) => {
    await emit(PantryUpdated.create(payload));
    return { updated: payload.items.map((item) => item.id) };
  },
});
export const scanRecipe = defineHandler({
  trigger: ScanRecipe,
  handler: async ({ payload }, { getState }) => {
    const state = await getState(cookbookProjection);
    const saved = state.recipes.find(
      (item) => item.recipeId === payload.recipeId,
    );
    if (!saved) {
      throw new Error("Recipe not found. Read the cookbook again.");
    }
    return {
      recipeId: saved.recipeId,
      revision: saved.revision,
      title: saved.recipe.title,
      ingredientCount: saved.recipe.ingredients.length,
      ingredients: compare(state, saved.recipe),
    };
  },
});
export const changeLanguage = defineHandler({
  trigger: ChangeLanguage,
  handler: async ({ payload }, { emit }) => {
    await emit(LanguageChanged.create(payload));
  },
});
