import { z } from "zod";
import { defineDynamicBotTemplate, shellQuote } from "stelisjs";
import {
  ReadCookbook,
  ScanRecipe,
  UpdatePantry,
  AddRecipe,
  EditRecipe,
  PictureIngredients,
  WorkflowStatus,
} from "../commands/commands.ts";

const mcpTools = [
  WorkflowStatus,
  ReadCookbook,
  AddRecipe,
  EditRecipe,
  UpdatePantry,
  ScanRecipe,
  PictureIngredients,
];

const cliTools = ["Read", "WebSearch", "WebFetch"];
const cookbookTools = mcpTools.map((tool) => tool.name);
const toolOptions = [...cliTools, ...cookbookTools] as [string, ...string[]];
const sessionTools = [
  "stelis_get_run",
  "sendMessage",
  "getMessage",
  "getMessages",
];

function allowedTools(config: { allowedTools: string[] }) {
  return [
    ...config.allowedTools.map((tool) =>
      cookbookTools.some((name) => name === tool)
        ? `mcp__stelis__${tool}`
        : tool,
    ),
    ...sessionTools.map((tool) => `mcp__stelis__${tool}`),
  ];
}

export const claudeTemplate = defineDynamicBotTemplate({
  name: "claude",
  prompt:
    "Manage recipes and pantry stock. Use cookbook tools to read and save changes. Reply in the language WorkflowStatus returns.",
  configurable: {
    model: z
      .enum([
        "claude-fable-5-1",
        "claude-opus-5",
        "claude-sonnet-5",
        "claude-haiku-4-5",
      ])
      .default("claude-sonnet-5")
      .meta({ title: "Model" }),
    effort: z
      .enum(["low", "medium", "high", "xhigh", "max"])
      .default("medium")
      .meta({ title: "Effort" }),
    allowedTools: z
      .array(z.enum(toolOptions))
      .default(toolOptions)
      .meta({ title: "Allowed tools" }),
  },
  newSession: (session, config) => {
    const conversation =
      session.resume === undefined
        ? `--session-id ${session.runId}`
        : `--resume ${session.resume}`;
    return `claude --model ${shellQuote(config.model)} --effort ${config.effort} --mcp-config .mcp.json --strict-mcp-config --allowedTools ${shellQuote(allowedTools(config).join(","))} --permission-mode dontAsk --settings .claude/bot-hooks.json ${conversation} ${shellQuote(session.prompt)}`;
  },
  reopenTerminal: (session, config) =>
    `claude --model ${shellQuote(config.model)} --effort ${config.effort} --resume ${session.resume ?? session.runId}`,
  mcpTools,
});
