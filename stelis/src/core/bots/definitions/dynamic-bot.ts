import { z } from "zod";
import {
  defineBot,
  validateBotSpec,
  validateConfigurable,
  type BotConfig,
  type BotDef,
  type BotSpec,
} from "./bot.js";

export const DEFAULT_DYNAMIC_BOT_PROMPT = "Help the user with their requests.";

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
> extends Omit<BotSpec<Shape>, "id" | "configurable" | "instructions"> {
  configurable: Shape;
  /** The instructions of every bot made from this template, until the user edits them. */
  prompt?: string;
}

export interface DynamicBotTemplateDef<
  Shape extends z.ZodRawShape = any,
> extends Readonly<DynamicBotTemplateSpec<Shape>> {
  readonly prompt: string;
  readonly mcpTools: NonNullable<BotSpec["mcpTools"]>;
}

export function defineDynamicBotTemplate<Shape extends z.ZodRawShape>(
  spec: DynamicBotTemplateSpec<Shape>,
): DynamicBotTemplateDef<Shape> {
  validateBotSpec(spec);
  if (spec.prompt !== undefined && typeof spec.prompt !== "string") {
    throw new TypeError(`Bot "${spec.name}" prompt must be a string.`);
  }
  validateConfigurable(spec.name, spec.configurable);
  return {
    ...spec,
    prompt: spec.prompt ?? DEFAULT_DYNAMIC_BOT_PROMPT,
    mcpTools: spec.mcpTools ?? [],
  };
}

export function instantiateDynamicBot<Shape extends z.ZodRawShape>(
  template: DynamicBotTemplateDef<Shape>,
  id: string,
  name: string,
  input: z.input<z.ZodObject<Shape>>,
  options: { prompt?: string } = {},
): BotDef {
  const config = z
    .strictObject(template.configurable)
    .parse(input) as BotConfig<Shape>;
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
      mcpTools: template.mcpTools,
    }),
    configurable: template.configurable,
    config,
  };
}
