import { z } from "zod";
import type { GetState } from "../../eventsourcing/definitions/projection.js";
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

export const PROFILE_TOOL = "writeProfile";

const ONBOARDING_INSTRUCTIONS = [
  "You have no profile yet, so no one has told you what you are for.",
  "Before anything else, find out from the user what you should do: the work you take on, who it is for and how they want it done. Ask one or two short questions at a time.",
  `Once you know enough, call ${PROFILE_TOOL} with your profile: instructions to yourself, in the second person, that start every session you begin from then on. Then tell the user it is saved and that they can ask you to change it.`,
].join("\n");

function profileInstructions(profile: string | undefined): string {
  const written = profile?.trim();
  return written
    ? `${written}\n\nThis is your profile. When the user asks you to change what you do or how you do it, call ${PROFILE_TOOL} with the whole new profile, then tell them.`
    : ONBOARDING_INSTRUCTIONS;
}

export interface DynamicBotTemplateSpec<
  Shape extends z.ZodRawShape = z.ZodRawShape,
> extends Omit<
  BotSpec<Shape>,
  "id" | "configurable" | "instructions" | "mcpTools"
> {
  configurable: Shape;
  /** The profile the chat's form starts with. */
  prompt?: string;
  /** Commands and queries, or the names of ones in the config's `mcp.tools`. */
  mcpTools?: readonly (BotTool | string)[];
  /** Makes the folder a new bot works in and returns its absolute path; the chat sets it before the bot introduces itself. */
  folder?: (
    bot: { id: string; name: string; config: BotConfig<Shape> },
    ctx: { getState: GetState },
  ) => string | undefined | Promise<string | undefined>;
}

export interface DynamicBotTemplateDef<
  Shape extends z.ZodRawShape = any,
> extends Readonly<Omit<DynamicBotTemplateSpec<Shape>, "mcpTools">> {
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
  if (spec.folder !== undefined && typeof spec.folder !== "function") {
    throw new TypeError(`Bot "${spec.name}" folder must be a function.`);
  }
  return {
    ...spec,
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
      instructions: profileInstructions(options.prompt),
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
