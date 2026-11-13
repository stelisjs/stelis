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
  reopenedSessionPrompt?: string;
}

export interface DynamicBotInstanceOptions extends DynamicBotPrompts {
  withinMs?: number;
}

export const DEFAULT_DYNAMIC_BOT_PROMPTS = {
  newSessionPrompt: "Help the user with their requests.",
  reopenedSessionPrompt: "Continue helping the user with their latest requests.",
};

export function dynamicBotPromptDefaults(
  template: DynamicBotTemplateDef,
): Required<DynamicBotPrompts> {
  return {
    newSessionPrompt:
      typeof template.newSessionPrompt === "string"
        ? template.newSessionPrompt
        : DEFAULT_DYNAMIC_BOT_PROMPTS.newSessionPrompt,
    reopenedSessionPrompt:
      typeof template.reopenedSessionPrompt === "string"
        ? template.reopenedSessionPrompt
        : DEFAULT_DYNAMIC_BOT_PROMPTS.reopenedSessionPrompt,
  };
}

function interpolatePrompt(prompt: string, state: Record<string, unknown>): string {
  return prompt.replace(/\{\{\s*([\w]+)\s*\}\}/g, (placeholder, key: string) => {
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
    if (Object.hasOwn(value, "toString") && typeof value.toString === "function") {
      return value.toString();
    }
    return JSON.stringify(value);
  });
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
>(spec: DynamicBotTemplateSpec<Shape, State>): DynamicBotTemplateDef<Shape, State> {
  validateBotSpec(spec);
  validateConfigurable(spec.name, spec.configurable);
  return {
    ...spec,
    newSessionPrompt: spec.newSessionPrompt ?? DEFAULT_DYNAMIC_BOT_PROMPTS.newSessionPrompt,
    reopenedSessionPrompt:
      spec.reopenedSessionPrompt ??
      spec.newSessionPrompt ??
      DEFAULT_DYNAMIC_BOT_PROMPTS.reopenedSessionPrompt,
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
  options: DynamicBotInstanceOptions = {},
): BotDef<State> {
  if (options.withinMs !== undefined && !template.reopenSession) {
    throw new TypeError(`Template "${template.name}" does not support reopening sessions.`);
  }
  const config = z.strictObject(template.configurable).parse(input) as BotConfig<Shape>;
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
      newSessionPrompt: interpolate(options.newSessionPrompt ?? template.newSessionPrompt),
      reopenedSessionPrompt: interpolate(
        options.reopenedSessionPrompt ?? template.reopenedSessionPrompt,
      ),
      newSession: template.newSession,
      reopenSession: template.reopenSession && {
        ...template.reopenSession,
        withinMs: options.withinMs ?? template.reopenSession.withinMs,
      },
      reopenTerminal: template.reopenTerminal,
      mcpTools: template.mcpTools,
    }),
    configurable: template.configurable,
    config,
  };
}
