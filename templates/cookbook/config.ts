import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { addRecipe, editRecipe } from "./handlers/recipes.ts";
import { pictureIngredients } from "./handlers/ingredients.ts";
import { workflowStatus } from "./handlers/status.ts";
import { cookbookBot } from "./bots/bots.ts";
import { claudeTemplate } from "./bots/claude-template.ts";
import { templateBot } from "./bots/template.ts";
import { changeTemplate } from "./workflows/template.ts";
import { changeLanguage, readCookbook, scanRecipe, updatePantry } from "./handlers/tools.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  commands,
  handlers: [
    changeLanguage,
    readCookbook,
    addRecipe,
    editRecipe,
    workflowStatus,
    scanRecipe,
    updatePantry,
    pictureIngredients,
  ],
  workflows: [changeTemplate],
  bots: [cookbookBot, templateBot],
  dynamicBotTemplates: [claudeTemplate],
  mcp: {
    tools: [
      commands.WorkflowStatus,
      commands.ReadCookbook,
      commands.AddRecipe,
      commands.EditRecipe,
      commands.UpdatePantry,
      commands.ScanRecipe,
      commands.PictureIngredients,
      changeTemplate,
    ],
  },
  emitFromUi: false,
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/cookbook" },
  ],
} satisfies StelisConfig;
