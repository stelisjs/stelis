import { randomUUID } from "node:crypto";
import { defineWorkflow } from "stelisjs";
import { AddRecipe, EditRecipe } from "../commands/commands.ts";
import { RecipeSaved } from "../events/events.ts";
import { cookbook, initial } from "../events/projection.ts";
import { opencodeWorker, prepareRecipe } from "./recipeAgent.ts";

export const addRecipe = defineWorkflow({
  name: "addRecipe", trigger: AddRecipe, maxConcurrent: 1,
  handler: async ({ payload }, { fold, execute, emit }) => {
    const state = await fold(cookbook, initial);
    const result = await prepareRecipe(execute, payload.request, state);
    const recipeId = randomUUID();
    await emit(RecipeSaved.create({ recipeId, revision: 1, recipe: result.recipe }));
    return { recipeId, revision: 1, title: result.recipe.title, summary: result.summary, sources: result.sources };
  },
});

export const editRecipe = defineWorkflow({
  name: "editRecipe", trigger: EditRecipe, maxConcurrent: 1,
  handler: async ({ payload }, { fold, execute, emit }) => {
    const state = await fold(cookbook, initial);
    const previous = state.recipes.find(item => item.recipeId === payload.recipeId);
    if (!previous) throw new Error("Recipe not found. Read the cookbook again.");
    const result = await prepareRecipe(execute, payload.request, state, previous, opencodeWorker);
    // Research and human questions can take time. Never overwrite intervening changes.
    const latest = (await fold(cookbook, initial)).recipes.find(item => item.recipeId === payload.recipeId);
    if (latest?.revision !== previous.revision) {
      throw new Error("The recipe changed while the agent was working. Retry the edit against the latest recipe.");
    }
    const revision = previous.revision + 1;
    await emit(RecipeSaved.create({ recipeId: previous.recipeId, revision, recipe: result.recipe }));
    return { recipeId: previous.recipeId, revision, title: result.recipe.title, summary: result.summary, sources: result.sources };
  },
});
