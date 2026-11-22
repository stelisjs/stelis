import { z } from "zod";
import { command } from "stelisjs";
import config, { claude } from "../dynamic-bot-valid/config.ts";
export default {
  ...config,
  dynamicBotTemplates: [
    { ...claude, mcpTools: [command("Read", z.object({}))] },
  ],
};
