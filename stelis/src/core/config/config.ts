import { z } from "zod";
import { DEFAULT_UPLOADS, type UploadOptions } from "../bots/attachment.js";
import {
  buildEventRegistry,
  type EventDef,
  type EventRegistry,
  type PendingEvent,
  type UiEventDef,
} from "../events/event.js";
import {
  buildCommandRegistry,
  buildQueryRegistry,
  isCommandDef,
  isQueryDef,
  type CommandDef,
  type CommandRecord,
  type CommandRegistry,
  type QueryDef,
  type QueryRegistry,
} from "../events/command.js";
import {
  isQueryHandler,
  validateWorkflow,
  workflowTriggers,
  type HandlerDef,
  type QueryHandlerDef,
  type WorkflowDef,
} from "../runs/workflow.js";
import { isBotDef, isToolWorkflow, type BotDef } from "../bots/bot.js";
import {
  defineDynamicBotTemplate,
  type DynamicBotTemplateSpec,
  type DynamicBotTemplateDef,
} from "../bots/dynamic-bot.js";
import { validateMcpTools, type StelisMcpConfig } from "./mcp-tools.js";
import type { SecretManager } from "../events/secret-ref.js";
import { secretFields } from "../events/secret.js";
import type { PluginOptionsProvider } from "../plugins/plugin-options.js";
import { mergePlugins, type StelisPlugin } from "./plugin.js";
import { REMOVED_CONFIG_KEYS } from "./removed-keys.js";
import { unknownTriggerType } from "../triggers/trigger-dispatcher.js";
import {
  stelisCommands,
  stelisEvents,
  triggerTemplate,
  type TriggerTemplate,
} from "../system/stelis-events.js";

export const DEFAULT_PORT = 1234;

export interface UiEntry {
  port: number;
  entrypoint: string;
}

export interface StelisConfig {
  plugins?: StelisPlugin[];
  port?: number;
  db: string;
  uploads?: UploadOptions;
  seedData?: readonly (PendingEvent & { streamId?: string })[];
  events: Record<string, EventDef | UiEventDef>;
  commands?: CommandRecord;
  workflows?: WorkflowDef[];
  handlers?: (HandlerDef | QueryHandlerDef)[];
  bots?: BotDef[];
  dynamicBotTemplates?: DynamicBotTemplateSpec<any, any>[];
  triggerTemplates?: TriggerTemplate[];
  mcp?: StelisMcpConfig;
  ui?: UiEntry[];
  secretManager?: SecretManager;
}

export type ResolvedStelisConfig = Omit<
  Required<StelisConfig>,
  "dynamicBotTemplates" | "uploads"
> & {
  uploads: Required<UploadOptions>;
  dynamicBotTemplates: DynamicBotTemplateDef[];
};

const PORT_RANGE_ERROR = '"port" must be a whole number between 0 and 65535.';

const portNumber = z
  .number()
  .int()
  .min(0, { error: PORT_RANGE_ERROR })
  .max(65535, { error: PORT_RANGE_ERROR });

const configSchema = z.object({
  plugins: z.array(z.custom<StelisPlugin>()).default([]),
  seedData: z
    .array(
      z.object({
        kind: z.literal("event").optional(),
        type: z.string().min(1),
        payload: z.unknown(),
        streamId: z.string().min(1).optional(),
      }),
      { error: '"seedData" must be a list of events.' },
    )
    .default([]),
  uploads: z
    .object({
      dir: z.string().min(1).default(DEFAULT_UPLOADS.dir),
      maxFileSize: z.number().int().positive().default(DEFAULT_UPLOADS.maxFileSize),
      maxFiles: z.number().int().positive().default(DEFAULT_UPLOADS.maxFiles),
    })
    .prefault({}),
  port: portNumber.default(DEFAULT_PORT),
  db: z.string({ error: '"db" is required (a Postgres connection URL string).' }),
  events: z.record(z.string(), z.custom<EventDef | UiEventDef>(), {
    error: '"events" is required (a Record<string, EventDef | UiEventDef>).',
  }),
  commands: z.record(z.string(), z.custom<CommandRecord[string]>()).default({}),
  workflows: z.array(z.custom<WorkflowDef>()).default([]),
  handlers: z.array(z.custom<HandlerDef | QueryHandlerDef>()).default([]),
  bots: z.array(z.custom<BotDef>()).default([]),
  dynamicBotTemplates: z.array(z.custom<DynamicBotTemplateDef>()).default([]),
  triggerTemplates: z.array(triggerTemplate).default([]),
  mcp: z
    .object({ tools: z.array(z.custom<StelisMcpConfig["tools"][number]>()).default([]) })
    .default({ tools: [] }),
  ui: z
    .array(
      z.object({
        port: portNumber,
        entrypoint: z.string({ error: 'each entry in "ui" needs an "entrypoint".' }),
      }),
    )
    .default([]),
  secretManager: z
    .record(
      z.string(),
      z.custom<SecretManager[string]>(
        (value) => {
          const secret = value as Partial<SecretManager[string]> | null;
          return (
            typeof secret?.get === "function" &&
            (secret.set === undefined || typeof secret.set === "function")
          );
        },
        { error: 'each entry in "secretManager" needs a `get` function, and `set` if given.' },
      ),
    )
    .default({}),
});

const HOST_ONLY = {
  db: true,
  port: true,
  uploads: true,
  secretManager: true,
} as const;
export type HostOnlyKey = keyof typeof HOST_ONLY;

const pluginSchema = configSchema
  .omit(HOST_ONLY)
  .extend({
    name: z.string(),
    description: z.string().optional(),
    icon: z.string().min(1).optional(),
    userSettings: z.custom<NonNullable<StelisPlugin["userSettings"]>>().optional(),
    fieldOptions: z
      .record(
        z.string(),
        z.custom<PluginOptionsProvider>((value) => typeof value === "function"),
      )
      .optional(),
  })
  .strict();

export interface LoadedConfig {
  config: ResolvedStelisConfig;
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
}

export class ConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConfigError";
  }
}

export function resolveConfig(config: unknown, configPath: string): LoadedConfig {
  if (config === null || typeof config !== "object") {
    throw new ConfigError(
      `Config at "${configPath}" must have a default export that is a config object ` +
        `(\`export default { ... } satisfies StelisConfig\`).`,
    );
  }

  assertNoRemovedKeys(config, configPath);
  const parsed = parseConfig(config, configPath);
  const resolved = inSection("plugins", configPath, () =>
    mergePlugins(parsed, (plugin) => pluginSchema.parse(plugin)),
  );
  resolved.dynamicBotTemplates = inSection("dynamicBotTemplates", configPath, () =>
    resolved.dynamicBotTemplates.map((template) => defineDynamicBotTemplate(template)),
  );

  const events: EventRegistry = inSection("events", configPath, () =>
    buildEventRegistry(resolved.events),
  );

  const commands: CommandRegistry = inSection("commands", configPath, () =>
    buildCommandRegistry(resolved.commands),
  );
  const queries: QueryRegistry = inSection("commands", configPath, () =>
    buildQueryRegistry(resolved.commands),
  );
  for (const def of [...events.values(), ...commands.values()]) {
    try {
      secretFields(def.schema);
    } catch (cause) {
      throw new ConfigError(
        `${def.kind === "event" ? "Event" : "Command"} "${def.name}" in config at "${configPath}": ${(cause as Error).message}`,
        { cause },
      );
    }
  }
  for (const name of commands.keys()) {
    if (events.has(name)) {
      throw new ConfigError(
        `Command "${name}" in config at "${configPath}" shares its name with an event. ` +
          `Names are unique across \`events\` and \`commands\`.`,
      );
    }
  }
  validateQueries(queries, events, configPath);
  validateTriggerTemplates(resolved.triggerTemplates, events, commands, configPath);

  const workflowNames = new Set<string>();
  for (const def of resolved.workflows) {
    if (workflowNames.has(def.name)) {
      throw new ConfigError(
        `Workflow "${def.name}" in config at "${configPath}" is defined twice. ` +
          `Each entry in \`workflows\` needs its own name.`,
      );
    }
    inSection("workflows", configPath, () => validateWorkflow(def));
    workflowNames.add(def.name);
  }

  try {
    assertOneHandlerPerCommand(resolved, commands);
    assertOneHandlerPerQuery(resolved.handlers, queries);
  } catch (cause) {
    throw new ConfigError(`${(cause as Error).message} (config at "${configPath}")`, { cause });
  }

  validateBots(resolved, configPath);
  validateBots(resolved, configPath, "dynamicBotTemplates");
  inSection("mcp", configPath, () => {
    validateMcpTools(resolved.mcp.tools);
    const sendable = [...Object.values(resolved.commands), ...Object.values(stelisCommands)];
    for (const tool of resolved.mcp.tools) {
      const entry = isCommandDef(tool) || isQueryDef(tool);
      if (entry ? !sendable.includes(tool) : !resolved.workflows.includes(tool)) {
        throw new TypeError(
          `MCP tool "${tool.name}" must be registered in ${entry ? "commands" : "workflows"}.`,
        );
      }
    }
    for (const bot of [...resolved.bots, ...resolved.dynamicBotTemplates]) {
      for (const tool of bot.mcpTools) {
        if (!resolved.mcp.tools.includes(tool)) {
          throw new TypeError(`Bot "${bot.name}" tool "${tool.name}" must be listed in mcp.tools.`);
        }
      }
    }
  });

  return {
    config: resolved,
    events,
    commands,
    queries,
  };
}

function validateBots(
  config: ResolvedStelisConfig,
  configPath: string,
  collection: "bots" | "dynamicBotTemplates" = "bots",
): void {
  const names = new Set<string>();
  const declared = new Set(config.workflows);
  const commands = new Set<CommandDef | QueryDef>([
    ...Object.values(config.commands).filter((def) => isCommandDef(def) || isQueryDef(def)),
    ...Object.values(stelisCommands),
  ]);
  for (const bot of config[collection]) {
    if (collection === "bots" && !isBotDef(bot)) {
      throw new ConfigError(
        `Invalid bot in config at "${configPath}". Each entry in \`bots\` must come from defineBot().`,
      );
    }
    const identity = collection === "bots" ? (bot as BotDef).id : bot.name;
    if (names.has(identity)) {
      throw new ConfigError(
        `Bot "${identity}" in config at "${configPath}" is defined twice. Each entry in \`${collection}\` needs its own ${collection === "bots" ? "ID" : "name"}.`,
      );
    }
    names.add(identity);
    validateBotTools(bot, configPath, commands, declared);
  }
}

function validateBotTools(
  bot: BotDef | DynamicBotTemplateDef,
  configPath: string,
  commands: Set<CommandDef | QueryDef>,
  declared: Set<WorkflowDef>,
): void {
  const toolNames = new Set<string>();
  for (const tool of bot.mcpTools) {
    if (toolNames.has(tool.name)) {
      throw new ConfigError(
        `Bot "${bot.name}" lists tool name "${tool.name}" twice. Tool names must be unique.`,
      );
    }
    toolNames.add(tool.name);
    if (isCommandDef(tool) || isQueryDef(tool)) {
      if (!commands.has(tool)) {
        throw new ConfigError(
          `Bot "${bot.name}" in config at "${configPath}" lists tool "${tool.name}", which is not in \`commands\`.`,
        );
      }
      continue;
    }
    if (!declared.has(tool)) {
      throw new ConfigError(
        `Bot "${bot.name}" in config at "${configPath}" lists tool "${tool.name}", which is not in \`workflows\`.`,
      );
    }
    if (!isToolWorkflow(tool)) {
      throw new ConfigError(
        `Bot "${bot.name}" in config at "${configPath}" lists tool "${tool.name}". Workflow tools need exactly one command trigger.`,
      );
    }
  }
}

export function assertOneHandlerPerCommand(
  declared: Pick<ResolvedStelisConfig, "workflows" | "handlers">,
  commands: CommandRegistry,
): void {
  const handlers = new Map<string, string>();
  const handledBy = [
    ...declared.workflows.map((def) => ({ def, label: `workflow "${def.name}"` })),
    ...declared.handlers
      .filter((def): def is HandlerDef => !isQueryHandler(def))
      .map((def) => ({ def, label: `handler for "${def.trigger.name}"` })),
  ];
  for (const { trigger, label } of handledBy.flatMap(({ def, label }) =>
    workflowTriggers(def).map((trigger) => ({ trigger, label })),
  )) {
    if (trigger.kind !== "command") continue;
    const name = trigger.name;
    if (!commands.has(name)) {
      throw new Error(`${label} triggers on command "${name}", which is not in \`commands\`.`);
    }
    const first = handlers.get(name);
    if (first !== undefined) {
      throw new Error(
        `Command "${name}" has two handlers: ${first} and ${label}. ` +
          `A command is handled by exactly one handler or workflow.`,
      );
    }
    handlers.set(name, label);
  }
  for (const name of commands.keys()) {
    if (!handlers.has(name)) {
      throw new Error(
        `Command "${name}" has no handler. Every command in \`commands\` is the ` +
          `trigger of exactly one handler or workflow.`,
      );
    }
  }
}

function validateQueries(queries: QueryRegistry, events: EventRegistry, configPath: string): void {
  for (const def of queries.values()) {
    if (secretFields(def.schema).length > 0) {
      throw new ConfigError(
        `Query "${def.name}" in config at "${configPath}" has a secret field in its input. ` +
          `A query's input travels in its URL, which ends up in access logs; send a command to pass a secret.`,
      );
    }
    if (events.has(def.name)) {
      throw new ConfigError(
        `Query "${def.name}" in config at "${configPath}" shares its name with an event. ` +
          `Names are unique across \`events\` and \`commands\`.`,
      );
    }
  }
}

function assertOneHandlerPerQuery(
  handlers: readonly (HandlerDef | QueryHandlerDef)[],
  queries: QueryRegistry,
): void {
  const handled = new Set<string>();
  for (const def of handlers.filter(isQueryHandler)) {
    const { name } = def.trigger;
    if (!queries.has(name)) {
      throw new Error(
        `handler for "${name}" answers query "${name}", which is not in \`commands\`.`,
      );
    }
    if (handled.has(name)) throw new Error(`Query "${name}" has two handlers.`);
    handled.add(name);
  }
  for (const name of queries.keys()) {
    if (!handled.has(name)) {
      throw new Error(
        `Query "${name}" has no handler. Every query in \`commands\` has exactly one.`,
      );
    }
  }
}

function validateTriggerTemplates(
  templates: readonly TriggerTemplate[],
  events: EventRegistry,
  commands: CommandRegistry,
  configPath: string,
): void {
  const systemEvents = buildEventRegistry(stelisEvents);
  const systemCommands = buildCommandRegistry(stelisCommands);
  const names = new Set<string>();
  for (const { name, trigger } of templates) {
    if (names.has(name)) {
      throw new ConfigError(
        `Trigger template "${name}" in config at "${configPath}" is defined twice. ` +
          `Each entry in \`triggerTemplates\` needs its own name.`,
      );
    }
    names.add(name);
    const issue = unknownTriggerType(trigger, (kind, type) =>
      kind === "event"
        ? events.has(type) || systemEvents.has(type)
        : commands.has(type) || systemCommands.has(type),
    );
    if (issue)
      throw new ConfigError(`Trigger template "${name}" in config at "${configPath}" ${issue}.`);
  }
}

function assertNoRemovedKeys(config: object, configPath: string): void {
  for (const [key, message] of Object.entries(REMOVED_CONFIG_KEYS)) {
    if (key in config) {
      throw new ConfigError(`Config at "${configPath}" declares "${key}": ${message}`);
    }
  }
}

function parseConfig(config: unknown, configPath: string): ResolvedStelisConfig {
  const result = configSchema.safeParse(config);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => {
        const field = issue.path.length ? issue.path.join(".") : "config";
        return `${field}: ${issue.message}`;
      })
      .join("; ");
    throw new ConfigError(`Config at "${configPath}" is invalid: ${details}.`);
  }
  return result.data;
}

function inSection<T>(section: string, configPath: string, build: () => T): T {
  try {
    return build();
  } catch (cause) {
    throw new ConfigError(
      `Invalid "${section}" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }
}
