import { z } from "zod";
import { instantiateDynamicBot } from "stelisjs";
import { seedData } from "../seedData.ts";
import { claudeTemplate } from "../bots/claude-template.ts";

const settings = seedData[0]!.payload;
export const cookbookBot = instantiateDynamicBot(
  claudeTemplate,
  settings.id,
  settings.name,
  z.object(claudeTemplate.configurable).parse(settings.config),
  settings,
);
