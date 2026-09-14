import { randomUUID } from "node:crypto";
import { defineWorkflow } from "stelisjs";
import { AddRecipe, EditRecipe } from "../commands/commands.ts";
import { RecipeSaved } from "../events/events.ts";
import { cookbook, initial } from "../events/projection.ts";

export const addRecipe = defineWorkflow({
  name: "addRecipe", trigger: AddRecipe, maxConcurrent: 1,
  handler: async ({ payload }, { emit }) => {
    const { recipe } = AddRecipe.schema.parse(payload);
    const recipeId = randomUUID();
    await emit(RecipeSaved.create({ recipeId, revision: 1, recipe }));
    return { recipeId, revision: 1, title: recipe.title };
  },
});

export const editRecipe = defineWorkflow({
  name: "editRecipe", trigger: EditRecipe, maxConcurrent: 1,
  handler: async ({ payload }, { fold, emit }) => {
    const { recipeId, expectedRevision, recipe } = EditRecipe.schema.parse(payload);
    const state = await fold(cookbook, initial);
    const previous = state.recipes.find(item => item.recipeId === recipeId);
    if (!previous) throw new Error("Recipe not found. Read the cookbook again.");
    // The chat agent may have researched or asked questions since its last read.
    if (previous.revision !== expectedRevision) {
      throw new Error("The recipe changed. Read the cookbook again and apply the edit to the latest recipe.");
    }
    const revision = previous.revision + 1;
    await emit(RecipeSaved.create({ recipeId, revision, recipe }));
    return { recipeId, revision, title: recipe.title };
  },
});
