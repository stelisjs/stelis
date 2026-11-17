import type { Scenario } from "stelisjs/testing";
import { ScanRecipe } from "../../commands/commands.ts";

export default {
  description: "refuses to scan a recipe the cookbook does not have",
  when: [ScanRecipe.create({ recipeId: crypto.randomUUID() })],
  rejected: "Recipe not found. Read the cookbook again.",
} satisfies Scenario;
