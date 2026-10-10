import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { DEFAULT_UPLOADS, type UploadOptions } from "../bots/attachment-store.js";
import {
  buildEventRegistry,
  type EventDef,
  type EventRegistry,
  type PendingEvent,
} from "../event-store/event.js";
import {
  buildCommandRegistry,
  isCommandDef,
  type CommandDef,
  type CommandRegistry,
} from "../event-store/command.js";
import {
  validateWorkflow,
  workflowTriggers,
  type HandlerDef,
  type WorkflowDef,
} from "../runs/workflow.js";
import type { UiEntry } from "../ui-host/ui-host.js";
import { isBotDef, isToolWorkflow, type BotDef } from "../bots/bot.js";
import {
  defineDynamicBotTemplate,
  type DynamicBotTemplateSpec,
  type DynamicBotTemplateDef,
} from "../bots/dynamic-bot.js";
import { validateMcpTools, type StelisMcpConfig } from "../mcp/project-tools.js";
import { reason } from "../client/http.js";
import type { SecretManager } from "../event-store/secret-ref.js";
import { secretFields } from "../event-store/secret.js";
import type { PluginOptionsProvider } from "./plugin-options.js";
import { mergePlugins, type StelisPlugin } from "./plugin.js";
import { REMOVED_CONFIG_KEYS } from "./removed-keys.js";
import { unknownTriggerType } from "../triggers/trigger-dispatcher.js";
import {
  stelisCommands,
  stelisEvents,
  triggerTemplate,
  type TriggerTemplate,
} from "../stelisEvents.js";

export const DEFAULT_PORT = 1234;

export interface StelisConfig {
  plugins?: StelisPlugin[];
  port?: number;
  db: string;
  uploads?: UploadOptions;
  seedData?: readonly (PendingEvent & { streamId?: string })[];
  events: Record<string, EventDef>;
  commands?: Record<string, CommandDef>;
  workflows?: WorkflowDef[];
  handlers?: HandlerDef[];
  bots?: BotDef[];
  dynamicBotTemplates?: DynamicBotTemplateSpec<any, any>[];
  triggerTemplates?: TriggerTemplate[];
  mcp?: StelisMcpConfig;
  ui?: UiEntry[];
  emitFromUi?: boolean;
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
  events: z.record(z.string(), z.custom<EventDef>(), {
    error: '"events" is required (a Record<string, EventDef>).',
  }),
  commands: z.record(z.string(), z.custom<CommandDef>()).default({}),
  workflows: z.array(z.custom<WorkflowDef>()).default([]),
  handlers: z.array(z.custom<HandlerDef>()).default([]),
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
  emitFromUi: z.boolean().default(true),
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
  emitFromUi: true,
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
}

export class ConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConfigError";
  }
}

export async function loadConfig(dir: string): Promise<LoadedConfig> {
  const configPath = resolveConfigPath(dir);

  let module: { default?: unknown };
  try {
    module = await import(pathToFileURL(configPath).href);
  } catch (cause) {
    throw new ConfigError(configLoadErrorMessage(configPath, cause), { cause });
  }

  return resolveConfig(module.default, configPath);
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
  } catch (cause) {
    throw new ConfigError(`${(cause as Error).message} (config at "${configPath}")`, { cause });
  }

  validateBots(resolved, configPath);
  validateBots(resolved, configPath, "dynamicBotTemplates");
  inSection("mcp", configPath, () => {
    validateMcpTools(resolved.mcp.tools);
    const sendable = [...Object.values(resolved.commands), ...Object.values(stelisCommands)];
    for (const tool of resolved.mcp.tools) {
      if (isCommandDef(tool) ? !sendable.includes(tool) : !resolved.workflows.includes(tool)) {
        throw new TypeError(
          `MCP tool "${tool.name}" must be registered in ${isCommandDef(tool) ? "commands" : "workflows"}.`,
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
  };
}

function validateBots(
  config: ResolvedStelisConfig,
  configPath: string,
  collection: "bots" | "dynamicBotTemplates" = "bots",
): void {
  const names = new Set<string>();
  const declared = new Set(config.workflows);
  const commands = new Set<CommandDef>([
    ...Object.values(config.commands),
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
  commands: Set<CommandDef>,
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
    if (isCommandDef(tool)) {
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
    ...declared.handlers.map((def) => ({ def, label: `handler for "${def.trigger.name}"` })),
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

const RUNNING_STELIS_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));

export function assertSingleStelisCopy(dir: string): void {
  const project = projectStelisRoot(dir);
  if (project === undefined || project === realpathSync(RUNNING_STELIS_ROOT)) return;

  throw new ConfigError(
    `This project imports its own copy of stelis, and the \`stelis\` running here ` +
      `is a different one:\n` +
      `  the project's:  ${project}\n` +
      `  this command's: ${RUNNING_STELIS_ROOT}\n` +
      `A project's workflows and the runtime that starts them have to be the ` +
      `same copy. Run the project's own CLI, \`pnpm stelis\` or \`npx stelisjs\`, or drop ` +
      `the dependency and use a global install alone.`,
  );
}

function projectStelisRoot(dir: string): string | undefined {
  let at = resolve(dir);
  for (;;) {
    const candidate = join(at, "node_modules", "stelisjs");
    if (existsSync(join(candidate, "package.json"))) return realpathSync(candidate);
    const parent = dirname(at);
    if (parent === at) return undefined;
    at = parent;
  }
}

const CONFIG_FILENAMES = ["config.ts", "config.js"];

function resolveConfigPath(dir: string): string {
  for (const name of CONFIG_FILENAMES) {
    const candidate = resolve(dir, name);
    if (existsSync(candidate)) {
      return candidate;
    }
  }
  throw new ConfigError(`No config.ts or config.js found in "${dir}".`);
}

const TYPE_STRIPPING_CODES = new Set([
  "ERR_UNKNOWN_FILE_EXTENSION",
  "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
]);

function configLoadErrorMessage(configPath: string, cause: unknown): string {
  const code = (cause as { code?: string } | undefined)?.code;
  const message = reason(cause);

  if (configPath.endsWith(".ts") && code !== undefined && TYPE_STRIPPING_CODES.has(code)) {
    return (
      `Failed to load config from "${configPath}": ${message}\n` +
      `Stelis runs a TypeScript config directly via Node's native type stripping, which ` +
      `requires Node >= 24 and erasable-syntax TypeScript only. Check your Node version ` +
      `(\`node --version\`) and that the config uses only type annotations Node can strip ` +
      `(no enums, namespaces, or parameter properties), or use a plain config.js instead.`
    );
  }

  return `Config at "${configPath}" threw while loading: ${message}`;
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
