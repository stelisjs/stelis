import { command, uiCommand } from "stelisjs/events";
import { z } from "zod";
import {
  IngredientId,
  Language,
  PantryItem,
  PantryTab,
  Recipe,
} from "../events/schema.ts";

export const ReadCookbook = command("ReadCookbook", z.object({}));
export const AddRecipe = command("AddRecipe", z.object({ recipe: Recipe }));
export const EditRecipe = command(
  "EditRecipe",
  z.object({
    recipeId: z.string().uuid(),
    expectedRevision: z.number().int().positive(),
    recipe: Recipe,
  }),
);
export const WorkflowStatus = command("WorkflowStatus", z.object({}));
export const UpdatePantry = command(
  "UpdatePantry",
  z.object({
    items: z
      .array(PantryItem)
      .min(1)
      .refine(
        (items) => new Set(items.map((item) => item.id)).size === items.length,
        "An ingredient can appear only once per update.",
      ),
  }),
);
export const ScanRecipe = command(
  "ScanRecipe",
  z.object({ recipeId: z.string().uuid() }),
);
export const ChangeLanguage = command(
  "ChangeLanguage",
  z.object({ language: Language }),
);
export const PictureIngredients = command(
  "PictureIngredients",
  z.object({
    images: z
      .array(
        z.object({
          id: IngredientId,
          image: z.url().regex(/^https?:\/\//),
          source: z.url().regex(/^https?:\/\//),
        }),
      )
      .min(1)
      .refine(
        (items) => new Set(items.map((item) => item.id)).size === items.length,
        "An ingredient can appear only once per update.",
      ),
  }),
);

export const ReadLocation = uiCommand("ReadLocation", z.object({}));
export const TurnPage = uiCommand(
  "TurnPage",
  z.object({ page: z.number().int().min(0) }),
);
export const OpenRecipe = uiCommand(
  "OpenRecipe",
  z.object({ page: z.number().int().min(0) }),
);
export const OpenChannel = uiCommand("OpenChannel", z.object({}));
export const OpenPantry = uiCommand("OpenPantry", z.object({ tab: PantryTab }));
export const ClosePanel = uiCommand("ClosePanel", z.object({}));
export const ChoosePantryTab = uiCommand(
  "ChoosePantryTab",
  z.object({ tab: PantryTab }),
);
export const SearchIngredients = uiCommand(
  "SearchIngredients",
  z.object({ query: z.string() }),
);
export const ShowImage = uiCommand(
  "ShowImage",
  z.object({ index: z.number().int().min(0) }),
);
export const MarkImageBroken = uiCommand(
  "MarkImageBroken",
  z.object({ image: z.string() }),
);
export const ChooseLanguage = uiCommand(
  "ChooseLanguage",
  z.object({ language: Language }),
);
export const SetStock = uiCommand("SetStock", z.object({ item: PantryItem }));
