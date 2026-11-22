import { eventUnion, projection, type Envelope } from "stelisjs/events";
import {
  IngredientImagesUpdated,
  LanguageChanged,
  PantryUpdated,
  RecipeSaved,
} from "./events.ts";
import type { Language, PantryItem, Recipe, Text } from "./schema.ts";

export const CookbookEvent = eventUnion(
  RecipeSaved,
  PantryUpdated,
  LanguageChanged,
  IngredientImagesUpdated,
);

export interface SavedRecipe {
  recipeId: string;
  revision: number;
  recipe: Recipe;
  addedAt: string;
}
export interface State {
  language: Language;
  recipes: SavedRecipe[];
  pantry: PantryItem[];
  ingredientImages: Record<string, string>;
}
export const initial: State = {
  language: "en",
  recipes: [],
  pantry: [],
  ingredientImages: {},
};

export function cookbook(state: State, event: Envelope): State {
  if (LanguageChanged.is(event)) {
    return { ...state, language: event.payload.language };
  }
  if (RecipeSaved.is(event)) {
    const previous = state.recipes.find(
      (item) => item.recipeId === event.payload.recipeId,
    );
    const saved = {
      ...event.payload,
      addedAt: previous?.addedAt ?? event.timestamp.toISOString(),
    };
    return {
      ...state,
      recipes: previous
        ? state.recipes.map((item) =>
            item.recipeId === saved.recipeId ? saved : item,
          )
        : [...state.recipes, saved],
    };
  }
  if (PantryUpdated.is(event)) {
    const pantry = new Map(state.pantry.map((item) => [item.id, item]));
    for (const item of event.payload.items) {
      pantry.set(item.id, item);
    }
    return { ...state, pantry: [...pantry.values()] };
  }
  if (IngredientImagesUpdated.is(event)) {
    const ingredientImages = { ...state.ingredientImages };
    for (const item of event.payload.items) {
      ingredientImages[item.id] = item.image;
    }
    return { ...state, ingredientImages };
  }
  return state;
}

export const cookbookProjection = projection(
  [RecipeSaved, PantryUpdated, LanguageChanged, IngredientImagesUpdated],
  {
    initial: () => initial,
    reduce: cookbook,
  },
);

export function scanRecipe(state: State, recipe: Recipe) {
  return recipe.ingredients.map((ingredient) => {
    const pantry = state.pantry.find((item) => item.id === ingredient.id);
    return {
      ...ingredient,
      pantry,
      available: pantry !== undefined && pantry.stock !== "out",
      image: state.ingredientImages[ingredient.id],
    };
  });
}

export function ingredientCatalog(state: State) {
  const catalog = new Map(
    state.pantry.map(({ id, name }) => [id, { id, name }]),
  );
  for (const { recipe } of state.recipes) {
    for (const { id, name } of recipe.ingredients) {
      catalog.set(id, { id, name });
    }
  }
  return [...catalog.values()].map((item) => ({
    ...item,
    image: state.ingredientImages[item.id],
  }));
}

export function pantryToggle(
  state: State,
  ingredient: { id: string; name: Text },
  have: boolean,
): PantryItem {
  const existing = state.pantry.find((item) => item.id === ingredient.id);
  return {
    id: ingredient.id,
    name: ingredient.name,
    quantity: existing?.quantity ?? "",
    location: existing?.location ?? "pantry",
    stock: have ? "plenty" : "out",
  };
}
