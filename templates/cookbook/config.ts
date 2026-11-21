import {
  local,
  chatHandlers,
  executeCliCommandHandler,
  readSessionTitleHandler,
  reopenRunHandler,
  runAgentSessionHandler,
  type StelisConfig,
} from "stelisjs";
import discord from "stelisjs/plugins/discord";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { addRecipe, editRecipe } from "./handlers/recipes.ts";
import { pictureIngredients } from "./handlers/ingredients.ts";
import { workflowStatus } from "./handlers/status.ts";
import { seedData } from "./seedData.ts";
import { claudeTemplate } from "./bots/claude-template.ts";
import { changeLanguage, readCookbook, scanRecipe, updatePantry } from "./handlers/tools.ts";

export default {
  plugins: [discord],
  api: local({
    db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
    port: 1234,
  }),
  events,
  seedData,
  commands,
  handlers: [
    executeCliCommandHandler,
    reopenRunHandler,
    runAgentSessionHandler,
    readSessionTitleHandler,
    ...chatHandlers,
    changeLanguage,
    readCookbook,
    addRecipe,
    editRecipe,
    workflowStatus,
    scanRecipe,
    updatePantry,
    pictureIngredients,
  ],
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
    ],
  },
  ui: [{ port: 1236, entrypoint: "./ui/cookbook" }],
} satisfies StelisConfig;
