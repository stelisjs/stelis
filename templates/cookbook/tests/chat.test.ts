import { toolName } from "stelisjs";
import { expect, test } from "vitest";
import config from "../config.ts";
import { cookbookBot } from "./seeded-bot.ts";

test("configures the dynamic cookbook bot and its command handlers", () => {
  expect(config).not.toHaveProperty("bots");
  expect(cookbookBot.mcpTools.map(toolName)).toEqual([
    "WorkflowStatus",
    "ReadCookbook",
    "AddRecipe",
    "EditRecipe",
    "UpdatePantry",
    "ScanRecipe",
    "PictureIngredients",
  ]);
  for (const tool of cookbookBot.mcpTools) {
    expect(Object.values(config.commands)).toContain(tool);
    expect(config.handlers.some((handler) => handler.trigger === tool)).toBe(true);
  }
  expect(config).not.toHaveProperty("processManagers");
});
