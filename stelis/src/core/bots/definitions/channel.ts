import { z } from "zod";
import type { WorkflowDef } from "../../workflows/definitions/workflow.js";
import { Subscription } from "../../system/events/stelis-events.js";
import { configureBot, type BotDef, type BotTool } from "./bot.js";

/** What a bot does differently in one channel; each field replaces the bot's own. */
export interface ChannelOverrides {
  instructions?: string;
  mcpTools?: readonly BotTool[];
  /** Settings from the bot's `configurable`, such as its model. */
  config?: Record<string, unknown>;
}

export interface ChannelSpec {
  id: string;
  name: string;
  bots: readonly ({
    bot: BotDef | string;
    notify: Subscription["notify"];
  } & ChannelOverrides)[];
  /** Started and stopped in this channel and its threads, from the chat or with `stelis.StartWorkflow`. */
  workflows?: readonly WorkflowDef<any>[];
}

export interface ChannelBot extends Subscription, Readonly<ChannelOverrides> {}

export interface ChannelDef {
  readonly id: string;
  readonly name: string;
  readonly bots: readonly ChannelBot[];
  readonly workflows: readonly WorkflowDef<any>[];
}

const nonEmpty = z.string().refine((value) => value.trim().length > 0, {
  error: "must not be empty",
});

const ChannelSpecSchema = z.object({
  id: nonEmpty,
  name: nonEmpty,
  bots: z.array(
    z.object({
      bot: z.union([
        nonEmpty,
        z.custom<BotDef>(
          (value) => typeof (value as BotDef | null)?.id === "string",
          { error: "must be a bot or a bot id" },
        ),
      ]),
      notify: Subscription.shape.notify,
      instructions: z.string().optional(),
      mcpTools: z.array(z.custom<BotTool>()).optional(),
      config: z.record(z.string(), z.unknown()).optional(),
    }),
  ),
  workflows: z
    .array(
      z.custom<WorkflowDef<any>>(
        (value) => (value as WorkflowDef<any> | null)?.kind === "workflow",
        { error: "must come from defineWorkflow()" },
      ),
    )
    .optional(),
});

export function defineChannel(spec: ChannelSpec): ChannelDef {
  const parsed = ChannelSpecSchema.safeParse(spec);
  if (!parsed.success) {
    throw new TypeError(
      `Channel "${String(spec?.id)}" is invalid:\n${z.prettifyError(parsed.error)}`,
    );
  }
  const bots = spec.bots.map(
    ({ bot, notify, instructions, mcpTools, config }): ChannelBot => ({
      bot: typeof bot === "string" ? bot : bot.id,
      notify,
      ...(instructions === undefined ? {} : { instructions }),
      ...(mcpTools === undefined ? {} : { mcpTools }),
      ...(config === undefined ? {} : { config }),
    }),
  );
  const ids = bots.map(({ bot }) => bot);
  const twice = ids.find((id, index) => ids.indexOf(id) !== index);
  if (twice !== undefined) {
    throw new TypeError(
      `Channel "${spec.id}" subscribes bot "${twice}" twice.`,
    );
  }
  const workflows = spec.workflows ?? [];
  const workflowIds = workflows.map((workflow) => workflow.id);
  const listedTwice = workflowIds.find(
    (id, index) => workflowIds.indexOf(id) !== index,
  );
  if (listedTwice !== undefined) {
    throw new TypeError(
      `Channel "${spec.id}" lists workflow "${listedTwice}" twice.`,
    );
  }
  return { id: spec.id, name: spec.name, bots, workflows };
}

export function botInChannel(
  bot: BotDef,
  channel: ChannelDef | undefined,
): BotDef {
  const entry = channel?.bots.find((each) => each.bot === bot.id);
  if (entry === undefined) {
    return bot;
  }
  const configured =
    entry.config === undefined
      ? bot
      : configureBot(bot, { config: { ...bot.config, ...entry.config } });
  return {
    ...configured,
    ...(entry.instructions === undefined
      ? {}
      : { instructions: entry.instructions }),
    ...(entry.mcpTools === undefined ? {} : { mcpTools: entry.mcpTools }),
  };
}

export function isChannelDef(value: unknown): value is ChannelDef {
  const def = value as ChannelDef | undefined;
  return (
    typeof def?.id === "string" &&
    typeof def.name === "string" &&
    Array.isArray(def.bots) &&
    Array.isArray(def.workflows)
  );
}
