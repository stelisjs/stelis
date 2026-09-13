import { defineHandler, defineWorkflow } from "stelisjs";
import { ChangeLanguage, ReadCookbook, ScanRecipe, UpdatePantry } from "../commands/commands.ts";
import { LanguageChanged, PantryUpdated } from "../events/events.ts";
import { cookbook, initial, scanRecipe as compare } from "../events/projection.ts";

export const readCookbook = defineWorkflow({
  name: "readCookbook", trigger: ReadCookbook,
  handler: async (_event, { fold }) => ({ ...await fold(cookbook, initial) }),
});
export const updatePantry = defineWorkflow({
  name: "updatePantry", trigger: UpdatePantry, maxConcurrent: 1,
  handler: async ({ payload }, { emit }) => {
    await emit(PantryUpdated.create(payload));
    return { updated: payload.items.map(item => item.id) };
  },
});
export const scanRecipe = defineWorkflow({
  name: "scanRecipe", trigger: ScanRecipe,
  handler: async ({ payload }, { fold }) => {
    const state = await fold(cookbook, initial);
    const saved = state.recipes.find(item => item.recipeId === payload.recipeId);
    if (!saved) throw new Error("Recipe not found. Read the cookbook again.");
    return {
      recipeId: saved.recipeId, revision: saved.revision, title: saved.recipe.title,
      ingredientCount: saved.recipe.ingredients.length,
      ingredients: compare(state, saved.recipe),
    };
  },
});
export const changeLanguage = defineHandler({
  trigger: ChangeLanguage,
  handler: async ({ payload }, { emit }) => { await emit(LanguageChanged.create(payload)); },
});
