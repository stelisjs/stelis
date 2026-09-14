import { command } from "stelisjs/events";
import { z } from "zod";
import { Language, PantryItem } from "../events/schema.ts";

export const ReadCookbook = command("ReadCookbook", z.object({}));
export const AddRecipe = command("AddRecipe", z.object({ request: z.string().trim().min(1) }));
export const EditRecipe = command("EditRecipe", z.object({
  recipeId: z.string().uuid(), request: z.string().trim().min(1),
}));
export const WorkflowStatus = command("WorkflowStatus", z.object({}));
export const ChangeTemplate = command("ChangeTemplate", z.object({ request: z.string().trim().min(1) }));
export const UpdatePantry = command("UpdatePantry", z.object({
  items: z.array(PantryItem).min(1).refine(items => new Set(items.map(item => item.id)).size === items.length, "An ingredient can appear only once per update."),
}));
export const ScanRecipe = command("ScanRecipe", z.object({ recipeId: z.string().uuid() }));
export const ChangeLanguage = command("ChangeLanguage", z.object({ language: Language }));
export const PictureIngredients = command("PictureIngredients", z.object({}));
