import { z } from "zod";
import {
  defineBot,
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
  string | ((session: BotSession, state: State, config: Config) => string);

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
  State extends Record<string, unknown> = Record<string, unknown>,
> extends Omit<
  BotSpec<State>,
  | "state"
  | "newSessionPrompt"
  | "reopenedSessionPrompt"
  | "newSession"
  | "reopenSession"
  | "connections"
> {
  configurable: Shape;
  state?: (
    session: BotSessionContext,
    config: DynamicBotConfig<Shape>,
  ) => State | PromiseLike<State>;
  newSessionPrompt?:
    string | ((state: ResolvedBotState<State>, config: DynamicBotConfig<Shape>) => string);
  reopenedSessionPrompt?:
    string | ((state: ResolvedBotState<State>, config: DynamicBotConfig<Shape>) => string);
  newSession: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>;
  reopenSession?: {
    withinMs: number;
    command: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>;
  };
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
  defineBot(spec as unknown as BotSpec);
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
  return { ...spec, mcpTools: spec.mcpTools ?? [] };
}

export function instantiateDynamicBot<
  Shape extends z.ZodRawShape,
  State extends Record<string, unknown>,
>(
  template: DynamicBotTemplateDef<Shape, State>,
  name: string,
  input: z.input<z.ZodObject<Shape>>,
): BotDef<State> {
  const config = z.strictObject(template.configurable).parse(input) as DynamicBotConfig<Shape>;
  const bindCli = (cli: DynamicBotCli<ResolvedBotState<State>, DynamicBotConfig<Shape>>) =>
    typeof cli === "function"
      ? (session: BotSession, state: ResolvedBotState<State>) => cli(session, state, config)
      : cli;
  const bindPrompt = (prompt: DynamicBotTemplateSpec<Shape, State>["newSessionPrompt"]) =>
    typeof prompt === "function"
      ? (state: ResolvedBotState<State>) => prompt(state, config)
      : prompt;
  return defineBot<State>({
    name,
    cwd: template.cwd,
    state: template.state ? (session) => template.state!(session, config) : undefined,
    newSessionPrompt: bindPrompt(template.newSessionPrompt),
    reopenedSessionPrompt: bindPrompt(template.reopenedSessionPrompt),
    newSession: bindCli(template.newSession),
    reopenSession: template.reopenSession && {
      withinMs: template.reopenSession.withinMs,
      command: bindCli(template.reopenSession.command),
    },
    mcpTools: template.mcpTools,
  });
}
