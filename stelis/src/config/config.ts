// Loading a project's `config.ts`: what a project declares to Stelis, and the
// validation and defaulting that turns it into the registries the runtime uses.

import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { z } from "zod";
import { buildEventRegistry, type EventDef, type EventRegistry } from "../event-store/event.js";
import {
  buildCommandRegistry,
  isCommandDef,
  type CommandDef,
  type CommandRegistry,
} from "../event-store/command.js";
import type { HandlerDef, WorkflowDef } from "../tasks/workflow.js";
import { isReservedTaskType, RESERVED_TASK_PREFIX, type TaskDef } from "../tasks/task.js";
import type { CronDef } from "../runs/cron-host.js";
import { parseCron } from "../runs/cron-schedule.js";
import type { UiEntry } from "../ui-host/ui-host.js";
import {
  connectorEventName,
  isConnectorTrigger,
  type Connector,
  type ConnectorTriggerDef,
} from "../connectors/connector.js";
import { isBotDef, isToolWorkflow, type BotDef } from "../bots/bot.js";
import {
  defineDynamicBotTemplate,
  type DynamicBotTemplateSpec,
  type DynamicBotTemplateDef,
} from "../bots/dynamic-bot.js";
import { validateMcpTools, type StelisMcpConfig } from "../mcp/project-tools.js";

// The port `stelis start` serves the API on when a project omits `port`.
export const DEFAULT_PORT = 1234;

// The contract a project's config default-exports. Only `events` and `db` are
// required; `loadConfig` defaults the rest.
export interface StelisConfig {
  // Defaults to `DEFAULT_PORT`.
  port?: number;
  db: string;
  events: Record<string, EventDef>;
  // Each command is handled by exactly one handler or workflow.
  commands?: Record<string, CommandDef>;
  tasks?: Record<string, TaskDef>;
  workflows?: WorkflowDef[];
  handlers?: HandlerDef[];
  connectors?: Connector[];
  // The bots `stelis start` hosts: each with state, a prompt, CLI commands for its
  // session, the commands and workflows it may use and the connections it listens on.
  bots?: BotDef[];
  dynamicBotTemplates?: DynamicBotTemplateSpec<any, any>[];
  // Named command and workflow tools added to the main MCP endpoint.
  mcp?: StelisMcpConfig;
  // The scripts `stelis start` runs on a schedule. Keyed by the task type each
  // entry's runs appear under, so a key shares the namespace of `tasks` without
  // reusing any of its names.
  crons?: Record<string, CronDef>;
  // The UIs `stelis start` serves, each on its own port. The dashboard is one of
  // these and nothing more: `{ port: 1235, entrypoint: "stelisjs/dashboard" }`.
  ui?: UiEntry[];
  // `false` makes `POST /api/events` refuse a browser, so a UI writes through
  // `send` alone. Defaults to `true`.
  emitFromUi?: boolean;
}

// An `StelisConfig` with every default filled in.
export type ResolvedStelisConfig = Omit<Required<StelisConfig>, "dynamicBotTemplates"> & {
  dynamicBotTemplates: DynamicBotTemplateDef[];
};

const PORT_RANGE_ERROR = '"port" must be a whole number between 0 and 65535.';

// Validates shape and applies defaults. Definitions stay opaque (`z.custom`);
// events are further validated by `buildEventRegistry`.
// Bounded so an out-of-range port is a config error the loader explains, rather
// than a raw `ERR_SOCKET_BAD_PORT` out of the listen call. 0 is allowed and means
// "any free port".
const portNumber = z
  .number()
  .int()
  .min(0, { error: PORT_RANGE_ERROR })
  .max(65535, { error: PORT_RANGE_ERROR });

const configSchema = z.object({
  port: portNumber.default(DEFAULT_PORT),
  db: z.string({ error: '"db" is required (a Postgres connection URL string).' }),
  events: z.record(z.string(), z.custom<EventDef>(), {
    error: '"events" is required (a Record<string, EventDef>).',
  }),
  commands: z.record(z.string(), z.custom<CommandDef>()).default({}),
  tasks: z.record(z.string(), z.custom<TaskDef>()).default({}),
  workflows: z.array(z.custom<WorkflowDef>()).default([]),
  handlers: z.array(z.custom<HandlerDef>()).default([]),
  connectors: z.array(z.custom<Connector>()).default([]),
  bots: z.array(z.custom<BotDef>()).default([]),
  dynamicBotTemplates: z.array(z.custom<DynamicBotTemplateDef>()).default([]),
  mcp: z
    .object({ tools: z.array(z.custom<StelisMcpConfig["tools"][number]>()).default([]) })
    .default({ tools: [] }),
  crons: z
    .record(
      z.string().min(1),
      z.object({
        // Parsed here, and asked for a fire once: an expression that parses but
        // never matches a date (a February 30th) is as dead as a bad one.
        cron: z
          .string({ error: 'each entry in "crons" needs a "cron" expression string.' })
          .check((ctx) => {
            try {
              parseCron(ctx.value).next(new Date());
            } catch (err) {
              ctx.issues.push({
                code: "custom",
                message: `not a valid cron expression: ${(err as Error).message}`,
                input: ctx.value,
              });
            }
          }),
        script: z.string({ error: 'each entry in "crons" needs a "script" path.' }).min(1, {
          error: 'each entry in "crons" needs a "script" path.',
        }),
        cwd: z.string().optional(),
      }),
    )
    .default({}),
  // Entrypoints are resolved when they are served, not here: an entry that points
  // nowhere costs that UI its port, not the boot.
  ui: z
    .array(
      z.object({
        port: portNumber,
        entrypoint: z.string({ error: 'each entry in "ui" needs an "entrypoint".' }),
      }),
    )
    .default([]),
  emitFromUi: z.boolean().default(true),
});

export interface LoadedConfig {
  config: ResolvedStelisConfig;
  events: EventRegistry;
  commands: CommandRegistry;
  // A task definition's key in `config.tasks`, the CLI's `--type` name.
  // Undefined if the definition is not registered.
  taskTypeOf(def: TaskDef): string | undefined;
}

export class ConfigError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "ConfigError";
  }
}

// Imports and validates the config in `dir` (`config.ts`, preferred, or
// `config.js`). The ESM cache pins the first import per path, so repeated calls
// for the same `dir` return the already-resolved config.
export async function loadConfig(dir: string): Promise<LoadedConfig> {
  const configPath = resolveConfigPath(dir);

  let module: { default?: unknown };
  try {
    module = await import(pathToFileURL(configPath).href);
  } catch (cause) {
    throw new ConfigError(configLoadErrorMessage(configPath, cause), { cause });
  }

  const config = module.default;
  if (config === null || typeof config !== "object") {
    throw new ConfigError(
      `Config at "${configPath}" must have a default export that is a config object ` +
        `(\`export default { ... } satisfies StelisConfig\`).`,
    );
  }

  assertNoRemovedKeys(config, configPath);
  const resolved = parseConfig(config, configPath);
  try {
    resolved.dynamicBotTemplates = resolved.dynamicBotTemplates.map((template) =>
      defineDynamicBotTemplate(template),
    );
  } catch (cause) {
    throw new ConfigError(
      `Invalid "dynamicBotTemplates" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }

  let events: EventRegistry;
  try {
    events = buildEventRegistry(resolved.events);
  } catch (cause) {
    throw new ConfigError(
      `Invalid "events" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }

  const connectorSubscriptions = validateConnectors(resolved, configPath);
  for (const subscription of connectorSubscriptions) {
    const existing = events.get(subscription.name);
    if (existing !== undefined && existing !== subscription) {
      throw new ConfigError(
        `Connector event "${subscription.name}" in config at "${configPath}" collides with another event.`,
      );
    }
    events.set(subscription.name, subscription);
  }

  let commands: CommandRegistry;
  try {
    commands = buildCommandRegistry(resolved.commands);
  } catch (cause) {
    throw new ConfigError(
      `Invalid "commands" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }
  for (const name of commands.keys()) {
    if (events.has(name)) {
      throw new ConfigError(
        `Command "${name}" in config at "${configPath}" shares its name with an event. ` +
          `Names are unique across \`events\` and \`commands\`.`,
      );
    }
  }

  const taskTypes = new Map<TaskDef, string>();
  for (const [type, def] of Object.entries(resolved.tasks)) {
    if (isReservedTaskType(type)) {
      throw new ConfigError(
        `Task "${type}" in config at "${configPath}" uses the reserved ` +
          `"${RESERVED_TASK_PREFIX}" namespace, which belongs to the tasks Stelis ships. ` +
          `Rename the entry in \`tasks\`.`,
      );
    }
    if (taskTypes.has(def)) {
      throw new ConfigError(
        `Task "${type}" in config at "${configPath}" reuses the same definition as ` +
          `task "${taskTypes.get(def)}". Each entry in \`tasks\` must be a distinct definition.`,
      );
    }
    taskTypes.set(def, type);
  }

  // A cron entry's key is the task type its runs appear under, so it lives in
  // the same namespace as `tasks`.
  for (const type of Object.keys(resolved.crons)) {
    if (isReservedTaskType(type)) {
      throw new ConfigError(
        `Cron "${type}" in config at "${configPath}" uses the reserved ` +
          `"${RESERVED_TASK_PREFIX}" namespace, which belongs to the tasks Stelis ships. ` +
          `Rename the entry in \`crons\`.`,
      );
    }
    if (type in resolved.tasks) {
      throw new ConfigError(
        `Cron "${type}" in config at "${configPath}" reuses a task type declared in ` +
          `\`tasks\`. A cron entry's key is the task type its runs appear under; ` +
          `rename one of the two.`,
      );
    }
  }

  const workflowNames = new Set<string>();
  for (const def of resolved.workflows) {
    if (workflowNames.has(def.name)) {
      throw new ConfigError(
        `Workflow "${def.name}" in config at "${configPath}" is defined twice. ` +
          `Each entry in \`workflows\` needs its own name.`,
      );
    }
    workflowNames.add(def.name);
  }

  try {
    assertOneHandlerPerCommand(resolved, commands);
  } catch (cause) {
    throw new ConfigError(`${(cause as Error).message} (config at "${configPath}")`, { cause });
  }

  validateBots(resolved, configPath);
  validateBots(resolved, configPath, "dynamicBotTemplates");
  try {
    validateMcpTools(resolved.mcp.tools);
    for (const tool of resolved.mcp.tools) {
      if (
        isCommandDef(tool)
          ? !Object.values(resolved.commands).includes(tool)
          : !resolved.workflows.includes(tool)
      ) {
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
  } catch (cause) {
    throw new ConfigError(
      `Invalid "mcp" in config at "${configPath}": ${(cause as Error).message}`,
      { cause },
    );
  }

  return {
    config: resolved,
    events,
    commands,
    taskTypeOf: (def) => taskTypes.get(def),
  };
}

export function subscriptionsForConnector(
  config: Pick<ResolvedStelisConfig, "workflows" | "handlers" | "bots">,
  connector: Connector,
): ConnectorTriggerDef[] {
  const found = new Map<string, ConnectorTriggerDef>();
  for (const { trigger } of connectorOwners(config)) {
    if (trigger.source.connector !== connector) continue;
    found.set(trigger.source.subscriptionId, trigger);
  }
  return [...found.values()];
}

// Every connector subscription in the config with who declared it: a workflow or
// handler through its trigger, a bot through its connections.
function connectorOwners(
  config: Pick<ResolvedStelisConfig, "workflows" | "handlers" | "bots">,
): { label: string; trigger: ConnectorTriggerDef }[] {
  const owners: { label: string; trigger: ConnectorTriggerDef }[] = [];
  for (const owner of [...config.workflows, ...config.handlers]) {
    if (!isConnectorTrigger(owner.trigger)) continue;
    const label =
      "name" in owner ? `Workflow "${owner.name}"` : `Handler for "${owner.trigger.name}"`;
    owners.push({ label, trigger: owner.trigger });
  }
  for (const bot of config.bots) {
    for (const trigger of bot.connections) {
      owners.push({ label: `Bot "${bot.name}"`, trigger });
    }
  }
  return owners;
}

function validateBots(
  config: ResolvedStelisConfig,
  configPath: string,
  collection: "bots" | "dynamicBotTemplates" = "bots",
): void {
  const names = new Set<string>();
  const declared = new Set(config.workflows);
  const commands = new Set(Object.values(config.commands));
  const connections = new Map<string, string>();
  for (const bot of config[collection]) {
    if (collection === "bots" && !isBotDef(bot)) {
      throw new ConfigError(
        `Invalid bot in config at "${configPath}". Each entry in \`bots\` must come from defineBot().`,
      );
    }
    if (names.has(bot.name)) {
      throw new ConfigError(
        `Bot "${bot.name}" in config at "${configPath}" is defined twice. Each entry in \`${collection}\` needs its own name.`,
      );
    }
    names.add(bot.name);
    if (bot.name in config.tasks || bot.name in config.crons) {
      throw new ConfigError(
        `Bot "${bot.name}" in config at "${configPath}" shares its name with a task type or cron key. ` +
          `Rename one of the two.`,
      );
    }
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
          `Bot "${bot.name}" in config at "${configPath}" lists tool "${tool.name}", whose trigger ` +
            `"${tool.trigger.name}" is an event. Workflow tools need a command trigger.`,
        );
      }
    }
    for (const trigger of "connections" in bot ? bot.connections : []) {
      if (!isConnectorTrigger(trigger)) {
        throw new ConfigError(
          `Bot "${bot.name}" in config at "${configPath}" has a connection that is not a connector subscription.`,
        );
      }
      if (trigger.source.provider !== "discord") {
        throw new ConfigError(
          `Bot "${bot.name}" in config at "${configPath}" listens on a "${trigger.source.provider}" connection; ` +
            `bots bind to Discord connections only.`,
        );
      }
      const owner = connections.get(trigger.name);
      if (owner !== undefined && owner !== bot.name) {
        throw new ConfigError(
          `Connection "${trigger.source.subscriptionId}" on connector "${trigger.source.connectionId}" ` +
            `in config at "${configPath}" is listened on by bots "${owner}" and "${bot.name}". ` +
            `A connection's messages belong to one bot.`,
        );
      }
      connections.set(trigger.name, bot.name);
    }
  }
}

function validateConnectors(
  config: ResolvedStelisConfig,
  configPath: string,
): ConnectorTriggerDef[] {
  const ids = new Map<string, Connector>();
  for (const connector of config.connectors) {
    if (
      connector === null ||
      typeof connector !== "object" ||
      typeof connector.id !== "string" ||
      connector.id.length === 0 ||
      typeof connector.provider !== "string" ||
      typeof connector.start !== "function" ||
      typeof connector.stop !== "function"
    ) {
      throw new ConfigError(
        `Invalid connector in config at "${configPath}". Each entry in \`connectors\` must be a connector definition.`,
      );
    }
    const first = ids.get(connector.id);
    if (first !== undefined) {
      throw new ConfigError(
        `Connector ID "${connector.id}" in config at "${configPath}" is defined twice.`,
      );
    }
    ids.set(connector.id, connector);
  }

  const registered = new Set(config.connectors);
  const definitions = new Map<string, string>();
  const subscriptions = new Map<string, ConnectorTriggerDef>();
  for (const { label, trigger } of connectorOwners(config)) {
    const source = trigger.source;
    if (!registered.has(source.connector)) {
      throw new ConfigError(
        `${label} in config at "${configPath}" uses connector "${source.connectionId}", but that connector is not in \`connectors\`.`,
      );
    }
    if (
      source.connectionId !== source.connector.id ||
      source.provider !== source.connector.provider
    ) {
      throw new ConfigError(`${label} has inconsistent connector source metadata.`);
    }
    const expectedName = connectorEventName(
      source.provider,
      source.connectionId,
      source.subscriptionId,
    );
    if (trigger.name !== expectedName) {
      throw new ConfigError(
        `${label} uses connector event "${trigger.name}", but its source identifies "${expectedName}".`,
      );
    }
    const key = `${source.connectionId}\0${source.subscriptionId}`;
    const serialized = stableJson(source.definition);
    const first = definitions.get(key);
    if (first !== undefined && first !== serialized) {
      throw new ConfigError(
        `Subscription "${source.subscriptionId}" on connector "${source.connectionId}" has conflicting definitions in config at "${configPath}".`,
      );
    }
    definitions.set(key, serialized);
    subscriptions.set(key, subscriptions.get(key) ?? trigger);
  }
  return [...subscriptions.values()];
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value !== null && typeof value === "object") {
    return `{${Object.entries(value)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => `${JSON.stringify(key)}:${stableJson(entry)}`)
      .join(",")}}`;
  }
  return JSON.stringify(value) ?? "undefined";
}

// A command is a request to one handler, so a second one is refused, and a
// command nothing handles would be recorded and then ignored.
export function assertOneHandlerPerCommand(
  declared: Pick<ResolvedStelisConfig, "workflows" | "handlers">,
  commands: CommandRegistry,
): void {
  const handlers = new Map<string, string>();
  const handledBy = [
    ...declared.workflows.map((def) => ({ def, label: `workflow "${def.name}"` })),
    ...declared.handlers.map((def) => ({ def, label: `handler for "${def.trigger.name}"` })),
  ];
  for (const { def, label } of handledBy) {
    if (def.trigger.kind !== "command") continue;
    const name = def.trigger.name;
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

// This copy of the library, from `<package>/stelis/dist/config/config.js`. The
// package root, so it compares against what `projectStelisRoot` resolves.
const STELIS_ROOT = resolve(fileURLToPath(new URL("../../../", import.meta.url)));

/**
 * Refuses to run a project's own code under a copy of Stelis other than the one
 * the project imports. Both copies work alone; mixed, they do not, because a
 * task's dispatch hook is installed in one copy's module state and read from
 * the other's, which fails at the first dispatch with an error naming none of
 * this. Called by the commands that load project modules into this process; a
 * command that only reads the config's port does not care whose copy wrote it.
 */
export function assertSingleStelisCopy(dir: string): void {
  const project = projectStelisRoot(dir);
  if (project === undefined || project === realpathSync(STELIS_ROOT)) return;

  throw new ConfigError(
    `This project imports its own copy of stelis, and the \`stelis\` running here ` +
      `is a different one:\n` +
      `  the project's:  ${project}\n` +
      `  this command's: ${STELIS_ROOT}\n` +
      `A project's tasks and workflows and the runtime that starts them have to be the ` +
      `same copy. Run the project's own CLI, \`pnpm stelis\` or \`npx stelisjs\`, or drop ` +
      `the dependency and use a global install alone.`,
  );
}

// The copy a bare `stelisjs` import resolves to from `dir`, found the way Node
// finds it: the nearest `node_modules/stelisjs` at or above it.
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

// The Node-version hint is earned only by the two error codes that actually mean
// type stripping failed. A plain `SyntaxError` does not: Node also raises one for a
// missing export anywhere in the config's import graph, and blaming type stripping
// for that hides the module and name that are really wrong. The underlying message
// rides along either way.
const TYPE_STRIPPING_CODES = new Set([
  // Node < 24, which will not load a `.ts` file at all.
  "ERR_UNKNOWN_FILE_EXTENSION",
  // Syntax that needs a transform rather than erasure, e.g. an enum.
  "ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX",
]);

function configLoadErrorMessage(configPath: string, cause: unknown): string {
  const code = (cause as { code?: string } | undefined)?.code;
  const message = cause instanceof Error ? cause.message : String(cause);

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

// Keys a project may still declare from an older Stelis: refused by name with
// what replaces them, rather than silently dropped by the schema.
const REMOVED_CONFIG_KEYS: Record<string, string> = {
  pipelines:
    "Pipelines are removed. Use `workflows` for steps as plain code, or `handlers` " +
    "for a command with no instance.",
  sessionConfig:
    "`sessionConfig` is removed. Give the task its own workflow step instead: an " +
    "`execute` whose `command` claims and works it.",
};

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
