import { describe, expect, test, vi } from "vitest";
import { testLog } from "stelisjs/testing";
import {
  TaskDispatched, WorkflowFailed, WorkflowSucceeded, WORKFLOW_STEP_TASK_TYPE,
  type WorkflowContext, type Execute,
} from "stelisjs";
import type { Envelope } from "stelisjs/events";
import { AddRecipe, EditRecipe, WorkflowStatus, ChangeLanguage, PictureIngredients, ScanRecipe, UpdatePantry } from "../commands/commands.ts";
import { IngredientImagesUpdated, LanguageChanged, RecipeSaved } from "../events/events.ts";
import { Recipe } from "../events/schema.ts";
import { cookbook, ingredientCatalog, initial, pantryToggle } from "../events/projection.ts";
import { changeLanguage, scanRecipe, updatePantry } from "../workflows/tools.ts";
import { addRecipe, editRecipe } from "../workflows/recipes.ts";
import { pictureIngredients } from "../workflows/ingredients.ts";
import { workflowStatus } from "../workflows/status.ts";
import { text } from "../ui/cookbook/i18n.ts";

const recipe = Recipe.parse({
  title: { en: "Tomato eggs", hr: "Jaja s rajčicom" }, section: "Breakfast",
  ingredients: [
    { id: "egg", name: { en: "Eggs", hr: "Jaja" }, amount: "2" },
    { id: "tomato", name: { en: "Tomatoes", hr: "Rajčice" }, amount: "200 g" },
  ], steps: [{ en: "Cook the tomatoes, then add the eggs.", hr: "Skuhajte rajčice, zatim dodajte jaja." }],
});
const result = { recipe, summary: "Added tomato eggs.", sources: ["https://example.com/recipe"] };
const recipeId = "00000000-0000-4000-8000-000000000001";
function kitchen() {
  const log = testLog();
  const events: Envelope[] = [];
  const worker = vi.fn<Execute>().mockResolvedValue(result);
  const context: WorkflowContext = {
    fold: async (reducer, initialState) => events.reduce(reducer, initialState),
    emit: async pending => { const event = log(pending); events.push(event); return event; },
    execute: worker as Execute,
    tasks: {}, signal: new AbortController().signal, workflowId: "test",
  };
  const seedRecipe = () => events.push(log(RecipeSaved.create({ recipeId, recipe, revision: 1 })));
  return { events, log, context, worker, seedRecipe };
}

describe("recipe workflows", () => {
  test("delegates the human request to a web-enabled worker and saves its validated result", async () => {
    const { log, events, context, worker } = kitchen();
    events.push(log(LanguageChanged.create({ language: "hr" })));
    const added = await addRecipe.handler(log(AddRecipe.create({ request: "Add tomato eggs from https://example.com/recipe" })), context);
    expect(worker).toHaveBeenCalledTimes(1);
    const step = worker.mock.calls[0]![0];
    expect(typeof step.command).toBe("function");
    const command = typeof step.command === "function" ? await step.command({ taskId: "worker-1" }) : step.command;
    expect(command).toContain("--session-id worker-1");
    expect(command).toContain("Saved language code: hr.");
    expect(command).not.toMatch(/English|Croatian/);
    expect(command).toContain("Read,WebSearch,WebFetch,mcp__stelis");
    expect(command).toContain("Add tomato eggs from https://example.com/recipe");
    expect(command).toContain("stelis_ask");
    expect(command).toContain("stelis_wait");
    const reopen = typeof step.reopen === "function" ? await step.reopen({ taskId: "worker-1" }) : step.reopen;
    expect(reopen).toContain("--resume worker-1");
    expect(step.result).toHaveProperty("recipe");
    expect(added).toMatchObject({ revision: 1, summary: result.summary, sources: result.sources });
    expect(events.reduce(cookbook, initial).recipes).toHaveLength(1);
  });
  test("keeps the book unchanged until the worker finishes, including while asking the human", async () => {
    const { log, events, context, worker } = kitchen();
    let answer!: (value: typeof result) => void;
    worker.mockImplementation(() => new Promise(resolve => { answer = resolve; }));
    const pending = addRecipe.handler(log(AddRecipe.create({ request: "Add a recipe; ask me for missing quantities" })), context);
    await vi.waitFor(() => expect(worker).toHaveBeenCalledOnce());
    expect(events).toHaveLength(0);
    answer(result);
    await pending;
    expect(events).toHaveLength(1);
  });
  test("edits an existing recipe in place using its current content", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    worker.mockResolvedValue({ ...result, recipe: { ...recipe, servings: "2" } });
    await editRecipe.handler(log(EditRecipe.create({ recipeId, request: "Set servings to two" })), context);
    const state = events.reduce(cookbook, initial);
    expect(state.recipes).toHaveLength(1);
    expect(state.recipes[0]).toMatchObject({ revision: 2, recipe: { servings: "2" } });
    expect(state.recipes[0]!.addedAt).toBe(events[0]!.timestamp.toISOString());
    const step = worker.mock.calls[0]![0];
    expect(await (step.command as (args: {taskId: string}) => string)({taskId: "edit"})).toContain("currentRecipe");
  });
  test("rejects intervening changes after the worker returns", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    worker.mockImplementation(async () => {
      events.push(log(RecipeSaved.create({ recipeId, revision: 2, recipe: { ...recipe, servings: "4" } })));
      return result;
    });
    await expect(editRecipe.handler(log(EditRecipe.create({ recipeId, request: "Set servings to two" })), context)).rejects.toThrow("changed while the agent was working");
    expect(events).toHaveLength(2);
    expect(events.reduce(cookbook, initial).recipes[0]!.recipe.servings).toBe("4");
  });
  test("refuses an unknown recipe before launching a worker", async () => {
    const { log, context, worker } = kitchen();
    await expect(editRecipe.handler(log(EditRecipe.create({ recipeId, request: "Edit this" })), context)).rejects.toThrow("not found");
    expect(worker).not.toHaveBeenCalled();
  });
  test.each(["failure", "invalid result"])("does not save after worker %s", async mode => {
    const { log, events, context, worker } = kitchen();
    if (mode === "failure") worker.mockRejectedValue(new Error("Could not fetch the recipe."));
    else worker.mockResolvedValue({ ...result, recipe: { ...recipe, ingredients: [] } });
    await expect(addRecipe.handler(log(AddRecipe.create({ request: "Add a recipe" })), context)).rejects.toThrow();
    expect(events).toHaveLength(0);
  });
});

describe("recipe status", () => {
  test("recovers worker IDs and failure reasons for this chat without assuming unfinished work is live", async () => {
    const { log, events, context } = kitchen();
    events.push(
      log(TaskDispatched.create({ taskId: "worker-1", taskType: WORKFLOW_STEP_TASK_TYPE, input: { workflow: "addRecipe" } }), { workflowId: "wf-1", correlationId: "chat-1" }),
      log(WorkflowFailed.create({ workflowId: "wf-1", name: "addRecipe", reason: "Missing Claude CLI" }), { correlationId: "chat-1" }),
      log(TaskDispatched.create({ taskId: "worker-2", taskType: WORKFLOW_STEP_TASK_TYPE, input: { workflow: "editRecipe" } }), { workflowId: "wf-2", correlationId: "chat-1" }),
      log(WorkflowSucceeded.create({ workflowId: "other", name: "addRecipe", result: {} }), { correlationId: "chat-2" }),
    );
    const status = await workflowStatus.handler(log(WorkflowStatus.create({}), { correlationId: "chat-1" }), context);
    expect(status!.workflows).toEqual([
      { workflowId: "wf-1", name: "addRecipe", taskId: "worker-1", status: "failed", reason: "Missing Claude CLI" },
      { workflowId: "wf-2", name: "editRecipe", taskId: "worker-2", status: "unfinished" },
    ]);
  });
});

describe("pantry and language", () => {
  test("patches pantry items and compares the current recipe, including out-of-stock items", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    const egg = { id: "egg", name: { en: "Eggs" }, quantity: "1", stock: "low" as const, location: "fridge" as const };
    const salt = { id: "salt", name: { en: "Salt" }, quantity: "1 kg", stock: "plenty" as const, location: "pantry" as const };
    await updatePantry.handler(log(UpdatePantry.create({ items: [egg, salt] })), context);
    let scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned!.ingredients).toMatchObject([{ id: "egg", amount: "2", available: true, pantry: { quantity: "1", stock: "low" } }, { id: "tomato", available: false }]);
    await updatePantry.handler(log(UpdatePantry.create({ items: [{ ...egg, stock: "out" }] })), context);
    expect(events.reduce(cookbook, initial).pantry).toContainEqual(salt);
    scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned!.ingredients).toMatchObject([{ available: false }, { available: false }]);
  });
  test("toggles pantry stock from the ingredient index, preserving quantity and location", () => {
    const salt = { id: "salt", name: { en: "Salt" }, quantity: "1 kg", stock: "out" as const, location: "pantry" as const };
    const state = { ...initial, pantry: [salt] };
    expect(pantryToggle(state, { id: "salt", name: salt.name }, true)).toEqual({ ...salt, stock: "plenty" });
    expect(pantryToggle(state, { id: "salt", name: salt.name }, false)).toEqual(salt);
    expect(pantryToggle(state, { id: "pepper", name: { en: "Pepper" } }, true))
      .toEqual({ id: "pepper", name: { en: "Pepper" }, quantity: "", location: "pantry", stock: "plenty" });
    expect(pantryToggle(state, { id: "pepper", name: { en: "Pepper" } }, false))
      .toEqual({ id: "pepper", name: { en: "Pepper" }, quantity: "", location: "pantry", stock: "out" });
  });
  test("toggles pantry stock the same way from a recipe's scanned ingredient as from the ingredient index", () => {
    const salt = { id: "salt", name: { en: "Salt" }, quantity: "1 kg", stock: "out" as const, location: "pantry" as const };
    const state = { ...initial, pantry: [salt] };
    const scanned = { id: "salt", name: salt.name, amount: "1 tsp", pantry: salt, available: false };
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
    expect(Recipe.safeParse({ ...recipe, ingredients: [...recipe.ingredients, recipe.ingredients[0]] }).success).toBe(false);
    expect(Recipe.safeParse({ ...recipe, images: ["javascript:alert(1)"] }).success).toBe(false);
  });
});


describe("ingredient catalog and pantry scans", () => {
  test("derives the catalog as soon as a recipe is saved, without a scan", async () => {
    const { log, events, context } = kitchen();
    const saved = await addRecipe.handler(log(AddRecipe.create({ request: "Add tomato eggs" })), context);
    const state = events.reduce(cookbook, initial);
    expect(ingredientCatalog(state)).toEqual(recipe.ingredients.map(({ id, name }) => ({ id, name })));
    expect(state.pantry).toEqual([]);
    expect(events.map(event => event.type)).toEqual(["RecipeSaved"]);
    const status = await workflowStatus.handler(log(WorkflowStatus.create({})), context);
    expect(status!.recipes).toEqual([{ recipeId: saved!.recipeId, revision: 1, title: recipe.title }]);
  });
  test("scans only read the current recipe and pantry", async () => {
    const { log, events, context, seedRecipe } = kitchen();
    seedRecipe();
    const before = [...events];
    for (let attempt = 0; attempt < 2; attempt++) {
      const scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
      expect(scanned).toMatchObject({ recipeId, revision: 1, ingredientCount: 2 });
      expect(scanned!.ingredients).toMatchObject([{ id: "egg", available: false }, { id: "tomato", available: false }]);
      expect(events).toEqual(before);
    }
  });
  test("edits update the catalog and preserve ingredients used by other recipes", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    const other = await addRecipe.handler(log(AddRecipe.create({ request: "Add another recipe" })), context);
    worker.mockResolvedValue({ ...result, recipe: { ...recipe, ingredients: [recipe.ingredients[0]!] } });
    await editRecipe.handler(log(EditRecipe.create({ recipeId, request: "Remove tomatoes" })), context);
    expect(ingredientCatalog(events.reduce(cookbook, initial)).map(item => item.id)).toEqual(["egg", "tomato"]);
    await editRecipe.handler(log(EditRecipe.create({ recipeId: other!.recipeId as string, request: "Remove tomatoes" })), context);
    expect(ingredientCatalog(events.reduce(cookbook, initial)).map(item => item.id)).toEqual(["egg"]);
    const scanned = await scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context);
    expect(scanned).toMatchObject({ recipeId, revision: 2, ingredientCount: 1 });
  });
  test("includes pantry-only ingredients and keeps them when removed from recipes", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    const tomato = { id: "tomato", name: { en: "Tomatoes" }, quantity: "0", stock: "out" as const, location: "fridge" as const };
    await updatePantry.handler(log(UpdatePantry.create({ items: [tomato] })), context);
    expect(ingredientCatalog(events.reduce(cookbook, initial))).toEqual([{ id: tomato.id, name: tomato.name }]);
    seedRecipe();
    worker.mockResolvedValue({ ...result, recipe: { ...recipe, ingredients: [{ ...recipe.ingredients[0]!, name: { en: "Chicken eggs", hr: "Kokošja jaja" } }] } });
    await editRecipe.handler(log(EditRecipe.create({ recipeId, request: "Remove tomatoes and clarify the eggs" })), context);
    const state = events.reduce(cookbook, initial);
    expect(ingredientCatalog(state)).toEqual([
      { id: tomato.id, name: tomato.name }, { id: "egg", name: { en: "Chicken eggs", hr: "Kokošja jaja" } },
    ]);
    expect(state.pantry).toEqual([tomato]);
  });
  test("rejects an unknown recipe without appending events", async () => {
    const { log, events, context } = kitchen();
    await expect(scanRecipe.handler(log(ScanRecipe.create({ recipeId })), context)).rejects.toThrow("not found");
    expect(events).toEqual([]);
  });
  test("includes pantry scan failures in the assistant's status", async () => {
    const { log, events, context } = kitchen();
    events.push(log(WorkflowFailed.create({ workflowId: "scan", name: "scanRecipe", reason: "Recipe not found" }), { correlationId: "c" }));
    const status = await workflowStatus.handler(log(WorkflowStatus.create({}), { correlationId: "c" }), context);
    expect(status!.workflows).toEqual([{ workflowId: "scan", name: "scanRecipe", status: "failed", reason: "Recipe not found" }]);
  });
});

describe("ingredient pictures", () => {
  test("finds and saves a picture only for ingredients missing one", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    worker.mockResolvedValue({ images: [{ id: "egg", image: "https://example.com/egg.jpg", source: "https://example.com/egg-source" }] });
    const outcome = await pictureIngredients.handler(log(PictureIngredients.create({})), context);
    const command = worker.mock.calls[0]![0];
    const built = typeof command.command === "function" ? await command.command({ taskId: "picture-1" }) : command.command;
    expect(built).toContain("egg");
    expect(built).toContain("tomato");
    expect(built).toContain("Read,WebSearch,WebFetch,mcp__stelis");
    expect(outcome).toEqual({ pictured: ["egg"], sources: ["https://example.com/egg-source"] });
    const state = events.reduce(cookbook, initial);
    expect(state.ingredientImages).toEqual({ egg: "https://example.com/egg.jpg" });
    expect(ingredientCatalog(state)).toContainEqual({ id: "egg", name: { en: "Eggs", hr: "Jaja" }, image: "https://example.com/egg.jpg" });
  });
  test("skips the worker once every ingredient already has a picture", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    events.push(log(IngredientImagesUpdated.create({ items: [
      { id: "egg", image: "https://example.com/egg.jpg" }, { id: "tomato", image: "https://example.com/tomato.jpg" },
    ] })));
    const outcome = await pictureIngredients.handler(log(PictureIngredients.create({})), context);
    expect(worker).not.toHaveBeenCalled();
    expect(outcome).toEqual({ pictured: [], sources: [] });
  });
  test("ignores a picture the worker returns for an id outside the request", async () => {
    const { log, events, context, worker, seedRecipe } = kitchen();
    seedRecipe();
    worker.mockResolvedValue({ images: [{ id: "pepper", image: "https://example.com/pepper.jpg", source: "https://example.com/pepper-source" }] });
    const outcome = await pictureIngredients.handler(log(PictureIngredients.create({})), context);
    expect(outcome).toEqual({ pictured: [], sources: [] });
    expect(events.reduce(cookbook, initial).ingredientImages).toEqual({});
  });
});
