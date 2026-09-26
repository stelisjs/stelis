import { z } from "zod";
import { defineDynamicBotTemplate, readLastEvent, shellQuote } from "stelisjs";
import {
  ReadCookbook,
  ScanRecipe,
  UpdatePantry,
  AddRecipe,
  EditRecipe,
  PictureIngredients,
  WorkflowStatus,
} from "../commands/commands.ts";
import { LanguageChanged } from "../events/events.ts";
import { initial } from "../events/projection.ts";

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
const sessionTools = ["stelis_get_task", "stelis_say", "stelis_chat_history"];

export const claudeTemplate = defineDynamicBotTemplate({
  name: "claude",
  newSessionPrompt:
    "Manage recipes and pantry stock. Use cookbook tools to read and save changes. Reply in {{languageCode}}.\n\nRecent messages:\n{{recentMessages}}",
  reopenedSessionPrompt: "{{pendingMessages}}",
  configurable: {
    model: z
      .enum(["claude-fable-5-1", "claude-opus-5", "claude-sonnet-5", "claude-haiku-4-5"])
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
  state: (session, config) => ({
    pendingMessages: session.getPendingMessages(),
    recentMessages: session.getMessages({ withinMs: 5 * 60_000 }),
    languageCode: async () =>
      (await readLastEvent(LanguageChanged, { url: session.stelisUrl }))?.payload.language ??
      initial.language,
    allowedTools: [
      ...config.allowedTools.map((tool) =>
        cookbookTools.some((name) => name === tool) ? `mcp__stelis__${tool}` : tool,
      ),
      ...sessionTools.map((tool) => `mcp__stelis__${tool}`),
    ],
  }),
  newSession: (session, state, config) =>
    `claude --model ${shellQuote(config.model)} --effort ${config.effort} --mcp-config .mcp.json --strict-mcp-config --allowedTools ${shellQuote(state.allowedTools.join(","))} --permission-mode dontAsk --settings .claude/bot-hooks.json --session-id ${session.taskId} ${shellQuote(session.prompt)}`,
  reopenSession: {
    withinMs: 5 * 60_000,
    command: (session, state, config) =>
      `claude --model ${shellQuote(config.model)} --effort ${config.effort} --mcp-config .mcp.json --strict-mcp-config --allowedTools ${shellQuote(state.allowedTools.join(","))} --permission-mode dontAsk --settings .claude/bot-hooks.json --resume ${session.sessions[0]} ${shellQuote(session.prompt)}`,
  },
  reopenTerminal: (session, _state, config) =>
    `claude --model ${shellQuote(config.model)} --effort ${config.effort} --resume ${session.sessions[0] ?? session.taskId}`,
  mcpTools,
});
