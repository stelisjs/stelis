import { defineHandler } from "stelisjs";
import { PictureIngredients } from "../commands/commands.ts";
import { IngredientImagesUpdated } from "../events/events.ts";
import { cookbookProjection, ingredientCatalog } from "../events/projection.ts";

export const pictureIngredients = defineHandler({
  trigger: PictureIngredients,
  handler: async ({ payload }, { getState, emit }) => {
    const { images: supplied } = PictureIngredients.schema.parse(payload);
    const state = await getState(cookbookProjection);
    const missing = ingredientCatalog(state).filter((item) => !item.image);
    if (!missing.length) {
      return { pictured: [], sources: [] };
    }
    const knownIds = new Set(missing.map((item) => item.id));
    const images = supplied.filter((item) => knownIds.has(item.id));
    if (!images.length) {
      return { pictured: [], sources: [] };
    }
    await emit(
      IngredientImagesUpdated.create({
        items: images.map(({ id, image }) => ({ id, image })),
      }),
    );
    return {
      pictured: images.map((item) => item.id),
      sources: images.map((item) => item.source),
    };
  },
});
