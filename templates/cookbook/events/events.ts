import { event, uiEvent } from "stelisjs/events";
import { z } from "zod";
import {
  IngredientId,
  Language,
  PantryItem,
  PantryTab,
  Recipe,
} from "./schema.ts";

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
export const LanguageChanged = event(
  "LanguageChanged",
  z.object({ language: Language }),
);
export const IngredientImagesUpdated = event(
  "IngredientImagesUpdated",
  z.object({
    items: z
      .array(
        z.object({ id: IngredientId, image: z.url().regex(/^https?:\/\//) }),
      )
      .min(1),
  }),
);

export const PageTurned = uiEvent(
  "PageTurned",
  z.object({ page: z.number().int().min(0) }),
);
export const ChatShown = uiEvent("ChatShown", z.object({}));
export const PantryShown = uiEvent("PantryShown", z.object({ tab: PantryTab }));
export const PanelClosed = uiEvent("PanelClosed", z.object({}));
export const PantryTabChosen = uiEvent(
  "PantryTabChosen",
  z.object({ tab: PantryTab }),
);
export const IngredientsSearched = uiEvent(
  "IngredientsSearched",
  z.object({ query: z.string() }),
);
export const ImageShown = uiEvent(
  "ImageShown",
  z.object({ index: z.number().int().min(0) }),
);
export const ImageBroken = uiEvent(
  "ImageBroken",
  z.object({ image: z.string() }),
);
export const LanguageRequested = uiEvent(
  "LanguageRequested",
  z.object({ language: Language }),
);
export const LanguageRejected = uiEvent("LanguageRejected", z.object({}));
export const StockRequested = uiEvent(
  "StockRequested",
  z.object({ id: IngredientId }),
);
export const StockRejected = uiEvent(
  "StockRejected",
  z.object({ id: IngredientId }),
);
