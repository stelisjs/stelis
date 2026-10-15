import { z } from "zod";
import {
  defineBot,
  validateBotSpec,
  type BotDef,
  type BotSession,
  type BotSessionContext,
  type BotSpec,
  type ResolvedBotState,
} from "./bot.js";

export type DynamicBotConfig<Shape extends z.ZodRawShape> = 0 extends 1 & Shape
  ? any
  : z.output<z.ZodObject<Shape>>;

export type DynamicBotCli<State, Config> =
  | string
  | ((session: BotSession, state: State, config: Config) => string);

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
    if (!Object.hasOwn(state, key)) return placeholder;
    const value = state[key];
    if (value === undefined || value === null) return "";
    if (typeof value !== "object") return String(value);
    if (Object.hasOwn(value, "toString") && typeof value.toString === "function")
      return value.toString();
    return JSON.stringify(value);
  });
}

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
  State extends Record<string, unknown> = Record<string, unknown>,
> extends Omit<
  BotSpec<State>,
  | "id"
  | "state"
  | "newSessionPrompt"
  | "reopenedSessionPrompt"
  | "newSession"
  | "reopenSession"
  | "reopenTerminal"
> {
  configurable: Shape;
  state?: (
    session: BotSessionContext,
    config: DynamicBotConfig<Shape>,
  ) => State | PromiseLike<State>;
  newSessionPrompt?:
    | string
    | ((state: ResolvedBotState<State>, config: DynamicBotConfig<Shape>) => string);
  reopenedSessionPrompt?:
    | string
    | ((state: ResolvedBotState<State>, config: DynamicBotConfig<Shape>) => string);
  newSession: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>;
  reopenSession?: {
    withinMs: number;
    command: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>;
  };
  reopenTerminal?: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>;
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
  validateBotSpec(spec as unknown as Omit<BotSpec, "id">);
  if (
    spec.configurable === null ||
    typeof spec.configurable !== "object" ||
    Array.isArray(spec.configurable) ||
    Object.values(spec.configurable).some((schema) => !(schema instanceof z.ZodType))
  ) {
    throw new TypeError(
      `Dynamic bot template "${spec.name}" configurable must be a map of Zod schemas.`,
    );
  }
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
  if (options.withinMs !== undefined && !template.reopenSession)
    throw new TypeError(`Template "${template.name}" does not support reopening sessions.`);
  const config = z.strictObject(template.configurable).parse(input) as DynamicBotConfig<Shape>;
  const bindCli = (cli: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>) =>
    typeof cli === "function"
      ? (session: BotSession, state: ResolvedBotState<State>) => cli(session, state, config)
      : cli;
  const bindPrompt = (prompt: DynamicBotTemplateSpec<Shape, State>["newSessionPrompt"]) =>
    typeof prompt === "function"
      ? (state: ResolvedBotState<State>) => prompt(state, config)
      : typeof prompt === "string"
        ? (state: ResolvedBotState<State>) => interpolatePrompt(prompt, state)
        : prompt;
  return defineBot<State>({
    id,
    name,
    cwd: template.cwd,
    state: template.state ? (session) => template.state!(session, config) : undefined,
    newSessionPrompt: bindPrompt(options.newSessionPrompt ?? template.newSessionPrompt),
    reopenedSessionPrompt: bindPrompt(
      options.reopenedSessionPrompt ?? template.reopenedSessionPrompt,
    ),
    newSession: bindCli(template.newSession),
    reopenSession: template.reopenSession && {
      withinMs: options.withinMs ?? template.reopenSession.withinMs,
      command: bindCli(template.reopenSession.command),
    },
    reopenTerminal: template.reopenTerminal && bindCli(template.reopenTerminal),
    mcpTools: template.mcpTools,
  });
}
