import { z } from "zod";
import {
  defineBot,
  validateBotSpec,
  validateConfigurable,
  type BotConfig,
  type BotDef,
  type BotSpec,
  type ResolvedBotState,
} from "./bot.js";

export interface DynamicBotPrompts {
  newSessionPrompt?: string;
}

export const DEFAULT_DYNAMIC_BOT_PROMPTS = {
  newSessionPrompt: "Help the user with their requests.",
};

export function dynamicBotPromptDefaults(
  template: DynamicBotTemplateDef,
): Required<DynamicBotPrompts> {
  return {
    newSessionPrompt:
      typeof template.newSessionPrompt === "string"
        ? template.newSessionPrompt
        : DEFAULT_DYNAMIC_BOT_PROMPTS.newSessionPrompt,
  };
}

function interpolatePrompt(
  prompt: string,
  state: Record<string, unknown>,
): string {
  return prompt.replace(
    /\{\{\s*([\w]+)\s*\}\}/g,
    (placeholder, key: string) => {
      if (!Object.hasOwn(state, key)) {
        return placeholder;
      }
      const value = state[key];
      if (value === undefined || value === null) {
        return "";
      }
      if (typeof value !== "object") {
        return String(value);
      }
      if (
        Object.hasOwn(value, "toString") &&
        typeof value.toString === "function"
      ) {
        return value.toString();
      }
      return JSON.stringify(value);
    },
  );
}

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
  State extends Record<string, unknown> = Record<string, unknown>,
> extends Omit<BotSpec<State, Shape>, "id" | "configurable"> {
  configurable: Shape;
}

export interface DynamicBotTemplateDef<
  Shape extends z.ZodRawShape = any,
  State extends Record<string, unknown> = any,
> extends Readonly<DynamicBotTemplateSpec<Shape, State>> {
  readonly mcpTools: NonNullable<BotSpec["mcpTools"]>;
}

export function defineDynamicBotTemplate<
  Shape extends z.ZodRawShape,
  State extends Record<string, unknown> = Record<string, never>,
>(
  spec: DynamicBotTemplateSpec<Shape, State>,
): DynamicBotTemplateDef<Shape, State> {
  validateBotSpec(spec);
  validateConfigurable(spec.name, spec.configurable);
  return {
    ...spec,
    newSessionPrompt:
      spec.newSessionPrompt ?? DEFAULT_DYNAMIC_BOT_PROMPTS.newSessionPrompt,
    mcpTools: spec.mcpTools ?? [],
  };
}

export function instantiateDynamicBot<
  Shape extends z.ZodRawShape,
  State extends Record<string, unknown>,
>(
  template: DynamicBotTemplateDef<Shape, State>,
  id: string,
  name: string,
  input: z.input<z.ZodObject<Shape>>,
  options: DynamicBotPrompts = {},
): BotDef<State> {
  const config = z
    .strictObject(template.configurable)
    .parse(input) as BotConfig<Shape>;
  const interpolate = (prompt: BotSpec<State, Shape>["newSessionPrompt"]) =>
    typeof prompt === "string"
      ? (state: ResolvedBotState<State>) => interpolatePrompt(prompt, state)
      : prompt;
  return {
    ...defineBot<State, Shape>({
      id,
      name,
      cwd: template.cwd,
      state: template.state,
      newSessionPrompt: interpolate(
        options.newSessionPrompt ?? template.newSessionPrompt,
      ),
      newSession: template.newSession,
      reopenTerminal: template.reopenTerminal,
      mcpTools: template.mcpTools,
    }),
    configurable: template.configurable,
    config,
  };
}
