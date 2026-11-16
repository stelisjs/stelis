import { describe, expect, test, vi } from "vitest";
import { testGetState, testLog } from "stelisjs/testing";
import {
  CommandFailed,
  CommandHandled,
  CommandRejected,
  RunStarted,
  STEP_RUN_TYPE,
  type HandlerContext,
} from "stelisjs";
import type { Envelope } from "stelisjs/events";
import {
  AddRecipe,
  EditRecipe,
  WorkflowStatus,
  ChangeLanguage,
  PictureIngredients,
  ScanRecipe,
  UpdatePantry,
} from "../commands/commands.ts";
import { IngredientImagesUpdated, RecipeSaved } from "../events/events.ts";
import { Recipe } from "../events/schema.ts";
import { cookbook, ingredientCatalog, initial, pantryToggle } from "../events/projection.ts";
import { changeLanguage, scanRecipe, updatePantry } from "../handlers/tools.ts";
import { addRecipe, editRecipe } from "../handlers/recipes.ts";
import { pictureIngredients } from "../handlers/ingredients.ts";
import { workflowStatus } from "../handlers/status.ts";
import { text } from "../ui/cookbook/i18n.ts";

const recipe = Recipe.parse({
  title: { en: "Tomato eggs", hr: "Jaja s rajčicom" },
  section: "Breakfast",
  ingredients: [
    { id: "egg", name: { en: "Eggs", hr: "Jaja" }, amount: "2" },
    { id: "tomato", name: { en: "Tomatoes", hr: "Rajčice" }, amount: "200 g" },
  ],
  steps: [
    { en: "Cook the tomatoes, then add the eggs.", hr: "Skuhajte rajčice, zatim dodajte jaja." },
  ],
});
const recipeId = "00000000-0000-4000-8000-000000000001";
function kitchen() {
  const log = testLog();
  const events: Envelope[] = [];
  const worker = vi
    .fn()
    .mockRejectedValue(new Error("Cookbook commands must not launch another agent."));
  const context: HandlerContext = {
    getState: testGetState(events),
    log: () => {},
    emit: async (pending) => {
      const event = log(pending);
      events.push(event);
      return event;
    },
    sendCommand: async () => {
      throw new Error("Unexpected command");
    },
    execute: worker,
    runs: { succeed: vi.fn(), fail: vi.fn() },
    kill: vi.fn(),
    runSession: vi.fn(),
    signal: new AbortController().signal,
  };
  const seedRecipe = () => events.push(log(RecipeSaved.create({ recipeId, recipe, revision: 1 })));
  return { events, log, context, worker, seedRecipe };
}

describe("recipe command handlers", () => {
  test("saves the recipe supplied by the chat agent without launching a worker", async () => {
    const { log, events, context, worker } = kitchen();
    const added = await addRecipe.handler(log(AddRecipe.create({ recipe })), context);
    expect(worker).not.toHaveBeenCalled();
    expect(added).toMatchObject({ revision: 1, title: recipe.title });
    expect(events.reduce(cookbook, initial).recipes).toEqual([
      {
        recipeId: added!.recipeId,
        revision: 1,
        recipe,
        addedAt: events[0]!.timestamp.toISOString(),
      },
    ]);
  });
  test("edits an existing recipe in place without launching a worker", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    await editRecipe.handler(
      log(
        EditRecipe.create({ recipeId, expectedRevision: 1, recipe: { ...recipe, servings: "2" } }),
      ),
      context,
    );
    const state = events.reduce(cookbook, initial);
    expect(state.recipes).toHaveLength(1);
    expect(state.recipes[0]).toMatchObject({ revision: 2, recipe: { servings: "2" } });
    expect(state.recipes[0]!.addedAt).toBe(events[0]!.timestamp.toISOString());
    expect(worker).not.toHaveBeenCalled();
  });
  test("rejects a stale edit and allows a retry against the latest revision", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    await editRecipe.handler(
      log(
        EditRecipe.create({ recipeId, expectedRevision: 1, recipe: { ...recipe, servings: "4" } }),
      ),
      context,
    );
    await expect(
      editRecipe.handler(
        log(
          EditRecipe.create({
            recipeId,
            expectedRevision: 1,
            recipe: { ...recipe, cookTime: "10 min" },
          }),
        ),
        context,
      ),
    ).rejects.toThrow("The recipe changed");
    expect(events).toHaveLength(2);
    const latest = events.reduce(cookbook, initial).recipes[0]!;
    expect(latest.recipe.servings).toBe("4");
    await editRecipe.handler(
      log(
        EditRecipe.create({
          recipeId,
          expectedRevision: latest.revision,
          recipe: { ...latest.recipe, cookTime: "10 min" },
        }),
      ),
      context,
    );
    expect(events.reduce(cookbook, initial).recipes[0]).toMatchObject({
      revision: 3,
      recipe: { servings: "4", cookTime: "10 min" },
    });
  });
  test("refuses an unknown recipe without saving", async () => {
    const { log, events, context, worker } = kitchen();
    await expect(
      editRecipe.handler(
        log(EditRecipe.create({ recipeId, expectedRevision: 1, recipe })),
        context,
      ),
    ).rejects.toThrow("not found");
    expect(events).toHaveLength(0);
    expect(worker).not.toHaveBeenCalled();
  });
  test.each([addRecipe, editRecipe])(
    "$trigger.name rejects invalid recipe data before saving",
    async (handler) => {
      const { log, events, context, worker } = kitchen();
      const event = log(handler.trigger.create({ recipeId, expectedRevision: 1, recipe }));
      event.payload = { recipeId, expectedRevision: 1, recipe: { ...recipe, ingredients: [] } };
      await expect(handler.handler(event, context)).rejects.toThrow();
      expect(events).toHaveLength(0);
      expect(worker).not.toHaveBeenCalled();
    },
  );
  test("requires structured recipe data and an edit revision", () => {
    expect(AddRecipe.schema.safeParse({ request: "Add tomato eggs" }).success).toBe(false);
    expect(EditRecipe.schema.safeParse({ recipeId, recipe }).success).toBe(false);
    for (const expectedRevision of [0, -1, 1.5]) {
      expect(EditRecipe.schema.safeParse({ recipeId, recipe, expectedRevision }).success).toBe(
        false,
      );
    }
  });
});

describe("recipe status", () => {
  test("recovers this chat's commands, their step runs and failure reasons without assuming pending ones are live", async () => {
    const { log, events, context } = kitchen();
    const added = log(AddRecipe.create({ recipe }), { correlationId: "chat-1" });
    const edited = log(EditRecipe.create({ recipeId, expectedRevision: 1, recipe }), {
      correlationId: "chat-1",
    });
    const elsewhere = log(AddRecipe.create({ recipe }), { correlationId: "chat-2" });
    events.push(
      added,
      log(
        RunStarted.create({
          runId: "step-1",
          runType: STEP_RUN_TYPE,
          tags: { commandId: added.id, handler: "AddRecipe" },
        }),
        { correlationId: "chat-1" },
      ),
      log(
        CommandFailed.create({
          commandId: added.id,
          command: "AddRecipe",
          reason: "Missing Claude CLI",
        }),
        { correlationId: "chat-1" },
      ),
      edited,
      elsewhere,
      log(CommandHandled.create({ commandId: elsewhere.id, command: "AddRecipe" }), {
        correlationId: "chat-2",
      }),
    );
    const status = await workflowStatus.handler(
      log(WorkflowStatus.create({}), { correlationId: "chat-1" }),
      context,
    );
    expect(status!.commands).toEqual([
      {
        commandId: added.id,
        command: "AddRecipe",
        runId: "step-1",
        status: "failed",
        reason: "Missing Claude CLI",
      },
      { commandId: edited.id, command: "EditRecipe", status: "pending" },
    ]);
  });
});

describe("pantry and language", () => {
  test("patches pantry items and compares the current recipe, including out-of-stock items", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    const egg = {
      id: "egg",
      name: { en: "Eggs" },
      quantity: "1",
      stock: "low" as const,
      location: "fridge" as const,
    };
    const salt = {
      id: "salt",
      name: { en: "Salt" },
      quantity: "1 kg",
      stock: "plenty" as const,
      location: "pantry" as const,
    };
    await updatePantry.handler(log(UpdatePantry.create({ items: [egg, salt] })), context);
    let scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned!.ingredients).toMatchObject([
      { id: "egg", amount: "2", available: true, pantry: { quantity: "1", stock: "low" } },
      { id: "tomato", available: false },
    ]);
    await updatePantry.handler(
      log(UpdatePantry.create({ items: [{ ...egg, stock: "out" }] })),
      context,
    );
    expect(events.reduce(cookbook, initial).pantry).toContainEqual(salt);
    scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned!.ingredients).toMatchObject([{ available: false }, { available: false }]);
  });
  test("toggles pantry stock from the ingredient index, preserving quantity and location", () => {
    const salt = {
      id: "salt",
      name: { en: "Salt" },
      quantity: "1 kg",
      stock: "out" as const,
      location: "pantry" as const,
    };
    const state = { ...initial, pantry: [salt] };
    expect(pantryToggle(state, { id: "salt", name: salt.name }, true)).toEqual({
      ...salt,
      stock: "plenty",
    });
    expect(pantryToggle(state, { id: "salt", name: salt.name }, false)).toEqual(salt);
    expect(pantryToggle(state, { id: "pepper", name: { en: "Pepper" } }, true)).toEqual({
      id: "pepper",
      name: { en: "Pepper" },
      quantity: "",
      location: "pantry",
      stock: "plenty",
    });
    expect(pantryToggle(state, { id: "pepper", name: { en: "Pepper" } }, false)).toEqual({
      id: "pepper",
      name: { en: "Pepper" },
      quantity: "",
      location: "pantry",
      stock: "out",
    });
  });
  test("toggles pantry stock the same way from a recipe's scanned ingredient as from the ingredient index", () => {
    const salt = {
      id: "salt",
      name: { en: "Salt" },
      quantity: "1 kg",
      stock: "out" as const,
      location: "pantry" as const,
    };
    const state = { ...initial, pantry: [salt] };
    const scanned = {
      id: "salt",
      name: salt.name,
      amount: "1 tsp",
      pantry: salt,
      available: false,
    };
    expect(pantryToggle(state, scanned, true)).toEqual({ ...salt, stock: "plenty" });
  });
  test("defaults to English and restores language changes through event replay", async () => {
    const { log, events, context } = kitchen();
    expect(initial.language).toBe("en");
    await changeLanguage.handler(log(ChangeLanguage.create({ language: "hr" })), context);
    expect(events[0]!.type).toBe("LanguageChanged");
    expect(events.reduce(cookbook, initial).language).toBe("hr");
    expect(text({ en: "Eggs" }, "hr")).toBe("Eggs");
    await changeLanguage.handler(log(ChangeLanguage.create({ language: "en" })), context);
    expect(events.reduce(cookbook, initial).language).toBe("en");
    expect(ChangeLanguage.schema.safeParse({ language: "unknown" }).success).toBe(false);
  });
  test("rejects duplicate ingredients and executable image URLs", () => {
    expect(
      Recipe.safeParse({ ...recipe, ingredients: [...recipe.ingredients, recipe.ingredients[0]] })
        .success,
    ).toBe(false);
    expect(Recipe.safeParse({ ...recipe, images: ["javascript:alert(1)"] }).success).toBe(false);
  });
});

describe("ingredient catalog and pantry scans", () => {
  test("derives the catalog as soon as a recipe is saved, without a scan", async () => {
    const { log, events, context } = kitchen();
    const saved = await addRecipe.handler(log(AddRecipe.create({ recipe })), context);
    const state = events.reduce(cookbook, initial);
    expect(ingredientCatalog(state)).toEqual(
      recipe.ingredients.map(({ id, name }) => ({ id, name })),
    );
    expect(state.pantry).toEqual([]);
    expect(events.map((event) => event.type)).toEqual(["RecipeSaved"]);
    const status = await workflowStatus.handler(log(WorkflowStatus.create({})), context);
    expect(status!.recipes).toEqual([
      { recipeId: saved!.recipeId, revision: 1, title: recipe.title },
    ]);
  });
  test("scans only read the current recipe and pantry", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    const before = [...events];
    for (let attempt = 0; attempt < 2; attempt++) {
      const scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
      expect(scanned).toMatchObject({ recipeId, revision: 1, ingredientCount: 2 });
      expect(scanned!.ingredients).toMatchObject([
        { id: "egg", available: false },
        { id: "tomato", available: false },
      ]);
      expect(events).toEqual(before);
    }
  });
  test("edits update the catalog and preserve ingredients used by other recipes", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    const other = await addRecipe.handler(log(AddRecipe.create({ recipe })), context);
    const updated = { ...recipe, ingredients: [recipe.ingredients[0]!] };
    await editRecipe.handler(
      log(EditRecipe.create({ recipeId, expectedRevision: 1, recipe: updated })),
      context,
    );
    expect(ingredientCatalog(events.reduce(cookbook, initial)).map((item) => item.id)).toEqual([
      "egg",
      "tomato",
    ]);
    await editRecipe.handler(
      log(
        EditRecipe.create({
          recipeId: other!.recipeId as string,
          expectedRevision: 1,
          recipe: updated,
        }),
      ),
      context,
    );
    expect(ingredientCatalog(events.reduce(cookbook, initial)).map((item) => item.id)).toEqual([
      "egg",
    ]);
    const scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned).toMatchObject({ recipeId, revision: 2, ingredientCount: 1 });
  });
  test("includes pantry-only ingredients and keeps them when removed from recipes", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    const tomato = {
      id: "tomato",
      name: { en: "Tomatoes" },
      quantity: "0",
      stock: "out" as const,
      location: "fridge" as const,
    };
    await updatePantry.handler(log(UpdatePantry.create({ items: [tomato] })), context);
    expect(ingredientCatalog(events.reduce(cookbook, initial))).toEqual([
      { id: tomato.id, name: tomato.name },
    ]);
    seedRecipe();
    const updated = {
      ...recipe,
      ingredients: [
        { ...recipe.ingredients[0]!, name: { en: "Chicken eggs", hr: "Kokošja jaja" } },
      ],
    };
    await editRecipe.handler(
      log(EditRecipe.create({ recipeId, expectedRevision: 1, recipe: updated })),
      context,
    );
    const state = events.reduce(cookbook, initial);
    expect(ingredientCatalog(state)).toEqual([
      { id: tomato.id, name: tomato.name },
      { id: "egg", name: { en: "Chicken eggs", hr: "Kokošja jaja" } },
    ]);
    expect(state.pantry).toEqual([tomato]);
  });
  test("rejects an unknown recipe without appending events", async () => {
    const { log, events, context } = kitchen();
    await expect(scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context)).rejects.toThrow(
      "not found",
    );
    expect(events).toEqual([]);
  });
  test("includes pantry scan failures in the assistant's status", async () => {
    const { log, events, context } = kitchen();
    const scan = log(ScanRecipe.create({ recipeId }), { correlationId: "c" });
    events.push(
      scan,
      log(
        CommandRejected.create({
          commandId: scan.id,
          command: "ScanRecipe",
          reason: "Recipe not found",
        }),
        { correlationId: "c" },
      ),
    );
    const status = await workflowStatus.handler(
      log(WorkflowStatus.create({}), { correlationId: "c" }),
      context,
    );
    expect(status!.commands).toEqual([
      { commandId: scan.id, command: "ScanRecipe", status: "rejected", reason: "Recipe not found" },
    ]);
  });
});

describe("ingredient pictures", () => {
  const egg = {
    id: "egg",
    image: "https://example.com/egg.jpg",
    source: "https://example.com/egg-source",
  };
  test("saves supplied pictures without launching a worker", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    const outcome = await pictureIngredients.handler(
      log(PictureIngredients.create({ images: [egg] })),
      context,
    );
    expect(worker).not.toHaveBeenCalled();
    expect(outcome).toEqual({ pictured: ["egg"], sources: [egg.source] });
    const state = events.reduce(cookbook, initial);
    expect(state.ingredientImages).toEqual({ egg: egg.image });
    expect(ingredientCatalog(state)).toContainEqual({
      id: "egg",
      name: { en: "Eggs", hr: "Jaja" },
      image: egg.image,
    });
  });
  test("preserves existing pictures and ignores unknown ingredients", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    const original = "https://example.com/original-egg.jpg";
    events.push(log(IngredientImagesUpdated.create({ items: [{ id: "egg", image: original }] })));
    const tomato = {
      id: "tomato",
      image: "https://example.com/tomato.jpg",
      source: "https://example.com/tomato-source",
    };
    const outcome = await pictureIngredients.handler(
      log(PictureIngredients.create({ images: [egg, tomato, { ...egg, id: "pepper" }] })),
      context,
    );
    expect(outcome).toEqual({ pictured: ["tomato"], sources: [tomato.source] });
    expect(events.reduce(cookbook, initial).ingredientImages).toEqual({
      egg: original,
      tomato: tomato.image,
    });
    expect(worker).not.toHaveBeenCalled();
    const before = [...events];
    expect(
      await pictureIngredients.handler(log(PictureIngredients.create({ images: [egg] })), context),
    ).toEqual({ pictured: [], sources: [] });
    expect(events).toEqual(before);
  });
  test("ignores pictures for ingredients no longer in the cookbook", async () => {
    const { log, events, context } = kitchen();
    const outcome = await pictureIngredients.handler(
      log(PictureIngredients.create({ images: [egg] })),
      context,
    );
    expect(outcome).toEqual({ pictured: [], sources: [] });
    expect(events).toEqual([]);
  });
  test("rejects duplicate ingredients and invalid image or source URLs", () => {
    for (const images of [
      [],
      [egg, egg],
      [{ ...egg, image: "javascript:alert(1)" }],
      [{ ...egg, source: "file:///tmp/egg" }],
    ]) {
      expect(PictureIngredients.schema.safeParse({ images }).success).toBe(false);
    }
  });
});
