import { z } from "zod";
import {
  defineBot,
  toolName,
  validateBotSpec,
  validateConfigurable,
  type BotConfig,
  type BotDef,
  type BotSpec,
  type BotTool,
} from "./bot.js";

export const DEFAULT_DYNAMIC_BOT_PROMPT = "Help the user with their requests.";

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
> extends Omit<
  BotSpec<Shape>,
  "id" | "configurable" | "instructions" | "mcpTools"
> {
  configurable: Shape;
  /** The instructions of every bot made from this template, until the user edits them. */
  prompt?: string;
  /** Commands and queries, or the names of ones in the config's `mcp.tools`. */
  mcpTools?: readonly (BotTool | string)[];
}

export interface DynamicBotTemplateDef<
  Shape extends z.ZodRawShape = any,
> extends Readonly<Omit<DynamicBotTemplateSpec<Shape>, "mcpTools">> {
  readonly prompt: string;
  readonly mcpTools: readonly BotTool[];
}

/** `listed` holds the config's `mcp.tools`, which the names in `mcpTools` stand for. */
export function defineDynamicBotTemplate<Shape extends z.ZodRawShape>(
  spec: DynamicBotTemplateSpec<Shape>,
  listed: readonly BotTool[] = [],
): DynamicBotTemplateDef<Shape> {
  validateBotSpec(spec);
  if (spec.prompt !== undefined && typeof spec.prompt !== "string") {
    throw new TypeError(`Bot "${spec.name}" prompt must be a string.`);
  }
  validateConfigurable(spec.name, spec.configurable);
  return {
    ...spec,
    prompt: spec.prompt ?? DEFAULT_DYNAMIC_BOT_PROMPT,
    mcpTools: (spec.mcpTools ?? []).map((tool) =>
      typeof tool === "string" ? listedTool(spec.name, tool, listed) : tool,
    ),
  };
}

function listedTool(
  bot: string,
  name: string,
  listed: readonly BotTool[],
): BotTool {
  const tool = listed.find((entry) => toolName(entry) === name);
  if (tool === undefined) {
    throw new TypeError(
      `Bot "${bot}" tool "${name}" must be listed in mcp.tools.`,
    );
  }
  return tool;
}

export function instantiateDynamicBot<Shape extends z.ZodRawShape>(
  template: DynamicBotTemplateDef<Shape>,
  id: string,
  name: string,
  input: z.input<z.ZodObject<Shape>>,
  options: { prompt?: string; pluginTools?: readonly BotTool[] } = {},
): BotDef {
  const config = z
    .strictObject(template.configurable)
    .parse(input) as BotConfig<Shape>;
  const mcpTools = [...template.mcpTools];
  for (const tool of options.pluginTools ?? []) {
    if (!mcpTools.some((each) => toolName(each) === toolName(tool))) {
      mcpTools.push(tool);
    }
  }
  return {
    ...defineBot<Shape>({
      id,
      name,
      instructions: options.prompt ?? template.prompt,
      ...(template.maxTurns === undefined
        ? {}
        : { maxTurns: template.maxTurns }),
      newSession: template.newSession,
      reopenTerminal: template.reopenTerminal,
      mcpTools,
      ...(template.agent === undefined ? {} : { agent: template.agent }),
    }),
    configurable: template.configurable,
    config,
  };
}
