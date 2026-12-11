import { z } from "zod";
import { command } from "stelisjs";
import config, { claude } from "../bot-template-valid/config.ts";
export default {
  ...config,
  botTemplates: [{ ...claude, mcpTools: [command("Read", z.object({}))] }],
};
