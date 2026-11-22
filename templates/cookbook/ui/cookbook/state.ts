import { eventUnion, type Envelope } from "stelisjs/events";
import type { z } from "zod";
import {
  ChatShown,
  ImageBroken,
  ImageShown,
  IngredientsSearched,
  LanguageRejected,
  LanguageRequested,
  PageTurned,
  PanelClosed,
  PantryShown,
  PantryTabChosen,
  StockRejected,
  StockRequested,
} from "../../events/events.ts";
import {
  cookbook,
  CookbookEvent,
  initial as emptyBook,
  type SavedRecipe,
  type State as Book,
} from "../../events/projection.ts";
import type { PantryTab } from "../../events/schema.ts";

export const StoreEvent = eventUnion(
  CookbookEvent,
  PageTurned,
  ChatShown,
  PantryShown,
  PanelClosed,
  PantryTabChosen,
  IngredientsSearched,
  ImageShown,
  ImageBroken,
  LanguageRequested,
  LanguageRejected,
  StockRequested,
  StockRejected,
);
export type StoreEvent = z.infer<typeof StoreEvent>;

export interface State {
  book: Book;
  page: number;
  panel?: "chat" | "pantry";
  pantryTab: PantryTab;
  search: string;
  image: number;
  brokenImages: readonly string[];
  savingLanguage: boolean;
  languageFailed: boolean;
  pendingStock: readonly string[];
  failedStock: readonly string[];
}

export const initial: State = {
  book: emptyBook,
  page: 0,
  pantryTab: "pantry",
  search: "",
  image: 0,
  brokenImages: [],
  savingLanguage: false,
  languageFailed: false,
  pendingStock: [],
  failedStock: [],
};

export function reduce(
  state: State,
  event: StoreEvent,
  envelope?: Envelope,
): State {
  const book = envelope ? cookbook(state.book, envelope) : state.book;
  switch (event.type) {
    case "PageTurned": {
      const { page } = event.payload;
      return page === state.page ? state : { ...state, page, image: 0 };
    }
    case "ChatShown":
      return { ...state, panel: "chat" };
    case "PantryShown":
      return {
        ...state,
        panel: "pantry",
        pantryTab: event.payload.tab,
        search: "",
        failedStock: [],
      };
    case "PanelClosed":
      return { ...state, panel: undefined };
    case "PantryTabChosen":
      return { ...state, pantryTab: event.payload.tab };
    case "IngredientsSearched":
      return { ...state, search: event.payload.query };
    case "ImageShown":
      return { ...state, image: event.payload.index };
    case "ImageBroken":
      return {
        ...state,
        brokenImages: [...state.brokenImages, event.payload.image],
      };
    case "LanguageRequested":
      return { ...state, savingLanguage: true, languageFailed: false };
    case "LanguageRejected":
      return { ...state, savingLanguage: false, languageFailed: true };
    case "LanguageChanged":
      return { ...state, book, savingLanguage: false };
    case "StockRequested": {
      const { id } = event.payload;
      return {
        ...state,
        pendingStock: [...without(state.pendingStock, id), id],
        failedStock: without(state.failedStock, id),
      };
    }
    case "StockRejected": {
      const { id } = event.payload;
      return {
        ...state,
        pendingStock: without(state.pendingStock, id),
        failedStock: [...without(state.failedStock, id), id],
      };
    }
    case "PantryUpdated": {
      const updated = new Set(event.payload.items.map((item) => item.id));
      return {
        ...state,
        book,
        pendingStock: state.pendingStock.filter((id) => !updated.has(id)),
      };
    }
    default:
      return { ...state, book };
  }
}

export const pageCount = (state: State) => state.book.recipes.length + 2;
export const currentPage = (state: State) =>
  Math.min(state.page, pageCount(state) - 1);
export const recipePage = (recipes: readonly SavedRecipe[], recipeId: string) =>
  recipes.findIndex((item) => item.recipeId === recipeId) + 2;

function without(ids: readonly string[], id: string): readonly string[] {
  return ids.includes(id) ? ids.filter((item) => item !== id) : ids;
}
