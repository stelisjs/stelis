import type { StelisConfig } from "stelisjs";
import discord from "stelisjs/plugins/discord";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { addRecipe, editRecipe } from "./handlers/recipes.ts";
import { pictureIngredients } from "./handlers/ingredients.ts";
import { workflowStatus } from "./handlers/status.ts";
import { seedData } from "./seedData.ts";
import { readSecret, writeSecret } from "./secrets.ts";
import { claudeTemplate } from "./bots/claude-template.ts";
import { changeLanguage, readCookbook, scanRecipe, updatePantry } from "./handlers/tools.ts";

export default {
  plugins: [discord],
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events,
  seedData,
  secretManager: {
    // kept in .stelis/secrets.json
    "discord.token": {
      get: async ({ version }) => readSecret("discord.token", version),
      set: async (value) => ({ version: await writeSecret("discord.token", value) }),
    },
  },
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
  emitFromUi: false,
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/cookbook" },
  ],
} satisfies StelisConfig;
