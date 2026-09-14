import { defineWorkflow } from "stelisjs";
import { PictureIngredients } from "../commands/commands.ts";
import { IngredientImagesUpdated } from "../events/events.ts";
import { cookbook, ingredientCatalog, initial } from "../events/projection.ts";
import { findIngredientImages } from "./ingredientAgent.ts";

export const pictureIngredients = defineWorkflow({
  name: "pictureIngredients", trigger: PictureIngredients, maxConcurrent: 1,
  handler: async (_event, { fold, execute, emit }) => {
    const state = await fold(cookbook, initial);
    const missing = ingredientCatalog(state).filter(item => !item.image);
    if (!missing.length) return { pictured: [], sources: [] };
    const found = await findIngredientImages(execute, missing.map(({ id, name }) => ({ id, name: name.en })));
    const knownIds = new Set(missing.map(item => item.id));
    const images = found.images.filter(item => knownIds.has(item.id));
    if (!images.length) return { pictured: [], sources: [] };
    await emit(IngredientImagesUpdated.create({ items: images.map(({ id, image }) => ({ id, image })) }));
    return { pictured: images.map(item => item.id), sources: images.map(item => item.source) };
  },
});
