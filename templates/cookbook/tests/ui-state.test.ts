import { describe, expect, test } from "vitest";
import { testLog } from "stelisjs/testing";
import type { PendingEvent } from "stelisjs/events";
import {
  ImageShown,
  LanguageChanged,
  LanguageRejected,
  LanguageRequested,
  PageTurned,
  PantryShown,
  PantryUpdated,
  RecipeSaved,
  StockRejected,
  StockRequested,
} from "../events/events.ts";
import { Recipe } from "../events/schema.ts";
import { currentPage, initial, reduce, StoreEvent, type State } from "../ui/cookbook/state.ts";

const recipe = Recipe.parse({
  title: { en: "Tomato eggs" },
  section: "Breakfast",
  ingredients: [{ id: "egg", name: { en: "Eggs" }, amount: "2" }],
  steps: [{ en: "Cook the eggs." }],
});
const recipeId = "00000000-0000-4000-8000-000000000001";
const salt = {
  id: "salt",
  name: { en: "Salt" },
  quantity: "",
  stock: "plenty",
  location: "pantry",
} as const;

const log = testLog();

function logged(state: State, ...events: PendingEvent[]): State {
  return events.reduce((next, pending) => {
    const envelope = log(pending);
    return reduce(next, StoreEvent.parse(envelope), envelope);
  }, state);
}

function apply(state: State, ...events: StoreEvent[]): State {
  return events.reduce((next, event) => reduce(next, event), state);
}

describe("the UI state", () => {
  test("folds server events into the book", () => {
    const state = logged(initial, RecipeSaved.create({ recipeId, revision: 1, recipe }));
    expect(state.book.recipes).toEqual([
      { recipeId, revision: 1, recipe, addedAt: expect.any(String) },
    ]);
  });

  test("keeps a deep-linked page until its recipe arrives", () => {
    let state = apply(initial, PageTurned.create({ page: 2 }));
    expect(currentPage(state)).toBe(1);
    state = logged(state, RecipeSaved.create({ recipeId, revision: 1, recipe }));
    expect(currentPage(state)).toBe(2);
  });

  test("shows the first image again after a page turn", () => {
    let state = apply(initial, ImageShown.create({ index: 2 }));
    state = apply(state, PageTurned.create({ page: 1 }));
    expect(state.image).toBe(0);
  });

  test("saves the language until the server records it", () => {
    let state = apply(initial, LanguageRequested.create({ language: "hr" }));
    expect(state.savingLanguage).toBe(true);
    state = logged(state, LanguageChanged.create({ language: "hr" }));
    expect(state).toMatchObject({ savingLanguage: false, book: { language: "hr" } });
  });

  test("reports a rejected language change", () => {
    const state = apply(
      initial,
      LanguageRequested.create({ language: "hr" }),
      LanguageRejected.create({}),
    );
    expect(state).toMatchObject({ savingLanguage: false, languageFailed: true });
  });

  test("holds a stock toggle until the pantry update arrives", () => {
    let state = apply(initial, StockRequested.create({ id: "salt" }));
    expect(state.pendingStock).toEqual(["salt"]);
    state = logged(state, PantryUpdated.create({ items: [salt] }));
    expect(state.pendingStock).toEqual([]);
    expect(state.book.pantry).toEqual([salt]);
  });

  test("marks a rejected stock toggle until the pantry is opened again", () => {
    let state = apply(
      initial,
      StockRequested.create({ id: "salt" }),
      StockRejected.create({ id: "salt" }),
    );
    expect(state).toMatchObject({ pendingStock: [], failedStock: ["salt"] });
    state = apply(state, PantryShown.create({ tab: "pantry" }));
    expect(state.failedStock).toEqual([]);
  });
});
