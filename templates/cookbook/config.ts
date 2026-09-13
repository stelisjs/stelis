import type { StelisConfig } from "stelisjs";
import * as events from "./events/events.ts";
import * as commands from "./commands/commands.ts";
import { addRecipe, editRecipe } from "./workflows/recipes.ts";
import { workflowStatus } from "./workflows/status.ts";
import { cookbookBot } from "./bots/bots.ts";
import { changeLanguage, readCookbook, scanRecipe, updatePantry } from "./workflows/tools.ts";

export default {
  port: 1234,
  db: process.env.DATABASE_URL ?? "postgres://stelis:stelis@localhost:5432/stelis",
  events, commands,
  handlers: [changeLanguage],
  workflows: [readCookbook, addRecipe, editRecipe, workflowStatus, scanRecipe, updatePantry],
  bots: [cookbookBot],
  emitFromUi: false,
  ui: [
    { port: 1235, entrypoint: "stelisjs/dashboard" },
    { port: 1236, entrypoint: "./ui/cookbook" },
  ],
} satisfies StelisConfig;
