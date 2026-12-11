import { z } from "zod";
import {
  DEFAULT_UPLOADS,
  type UploadOptions,
} from "../../bots/definitions/attachment.js";
import {
  buildEventRegistry,
  type EventDef,
  type EventRegistry,
  type PendingEvent,
  type UiEventDef,
} from "../../eventsourcing/definitions/event.js";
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
} from "../../eventsourcing/definitions/command.js";
import {
  isQueryHandler,
  validateHandler,
  validateProcessManager,
  type HandlerDef,
  type ProcessManagerDef,
  type ProcessManagerRecord,
  type QueryHandlerDef,
} from "../../runs/definitions/reaction.js";
import {
  isBotDef,
  toolDef,
  toolName,
  type BotDef,
} from "../../bots/definitions/bot.js";
import {
  isChannelDef,
  type ChannelDef,
} from "../../bots/definitions/channel.js";
import {
  defineDynamicBotTemplate,
  type DynamicBotTemplateSpec,
  type DynamicBotTemplateDef,
} from "../../bots/definitions/dynamic-bot.js";
import {
  isProjection,
  type Projection,
} from "../../eventsourcing/definitions/projection.js";
import {
  isReadModel,
  type ReadModelRecord,
} from "../../eventsourcing/definitions/read-model.js";
import { validateMcpTools, type StelisMcpConfig } from "./mcp-tools.js";
import {
  validateBotTriggers,
  type BotTriggerSpec,
} from "../../bots/definitions/bot-trigger.js";
import type { AgentsConfig } from "../definitions/agents.js";
import { SessionOptions } from "../../sessions/definitions/session.js";
import type { PluginOptionsProvider } from "../../plugins/services/plugin-options.js";
import { mergePlugins, type StelisPlugin } from "../definitions/plugin.js";
import type { ApiConfig, ResolvedApi } from "../definitions/api.js";
import type { StatusBarStyle } from "../../../shared/served-ui.js";
import { isChatCommand } from "../../bots/handlers/chat-handlers.js";
import {
  isWorkflowDef,
  workflowHandlers,
  type WorkflowDef,
} from "../../workflows/definitions/workflow.js";
import { isSessionStage } from "../../workflows/projections/workflows.js";
import { FINISH_STAGE_TOOL } from "../../sessions/services/session-launcher.js";
import {
  AdvanceWorkflow,
  AnswerStage,
  FinishStage,
  CreateChannel,
  CreateDynamicBot,
  ExecuteCliCommand,
  OpenChannel,
  ReadSessionTitle,
  ReadUserRole,
  ReopenRun,
  ResetChannelSession,
  RunAgentSession,
  SendBotReply,
  PostBotMessage,
  PostSystemMessage,
  SendChannelMessage,
  SetChannelDirectory,
  StartWorkflow,
  StopChannel,
  StopWorkflow,
  UpdateBotSettings,
  UpdateDynamicBot,
  WriteBotProfile,
  SetBotTrigger,
  RemoveBotTrigger,
  stelisCommands,
  stelisQueries,
} from "../../system/commands/stelis-commands.js";
import { stelisEvents } from "../../system/events/stelis-events.js";
import type { UserRoles } from "../../eventsourcing/services/access.js";
import { ConfigError } from "../errors/config-errors.js";

export const DEFAULT_PORT = 1234;

export interface UiEntry {
  port: number;
  entrypoint: string;
  /** How the status bar of `<Chat launcher="bar">` looks on this UI. */
  statusBar?: StatusBarStyle;
  /** Folded once when the server starts; the UI's stream begins with them. State must be plain JSON. */
  snapshots?: Record<string, Projection<any, any>>;
}

export type HandlerList = (HandlerDef | QueryHandlerDef)[];

export interface Group {
  handlers?: HandlerList;
  processManagers?: ProcessManagerRecord;
  readModels?: ReadModelRecord;
}

export interface ResolvedGroup {
  handlers: HandlerList;
  processManagers: ProcessManagerRecord;
  readModels: ReadModelRecord;
}

export interface StelisConfig {
  plugins?: StelisPlugin[];
  /** Where the project's API and log live: `local({ port, db })`. */
  api: ApiConfig;
  uploads?: UploadOptions;
  seedData?: readonly (PendingEvent & { streamId?: string })[];
  events: Record<string, EventDef | UiEventDef>;
  commands?: CommandRecord;
  processManagers?: ProcessManagerRecord;
  handlers?: HandlerList;
  /** Keyed by group name; `stelis start <group>` runs one group. */
  groups?: Record<string, Group>;
  /** Kept up to date from the log on the API process; one in a group runs on the process that runs the group. */
  readModels?: ReadModelRecord;
  /** What the sessions of each agent start with: `claude` for every `stelis.RunAgentSession` of that agent and every Claude bot. */
  agents?: AgentsConfig;
  bots?: BotDef[];
  /** Opened on start, with the bots each one subscribes. */
  channels?: ChannelDef[];
  /** Started with `workflow.start()` or `stelis.StartWorkflow`. */
  workflows?: WorkflowDef<any>[];
  dynamicBotTemplates?: DynamicBotTemplateSpec<any>[];
  /** Kept in memory so `getState` folds only new events; state must be plain data, as reads get a `structuredClone`. */
  cacheProjections?: Projection<any, any>[];
  mcp?: StelisMcpConfig;
  ui?: UiEntry[];
  /** The sources a form field names in `x-stelis-options`; a plugin's are named together with the plugin. */
  fieldOptions?: Record<string, PluginOptionsProvider>;
  /** Events a bot made in the chat may set a trigger on; a plugin's are for the bots that use the plugin. */
  botTriggers?: BotTriggerSpec[];
  /** Without it, every request has full access; with it, a handler answers `stelis.ReadUserRole`. */
  roles?: UserRoles;
}

export type ResolvedStelisConfig = Omit<
  Required<StelisConfig>,
  | "api"
  | "groups"
  | "dynamicBotTemplates"
  | "uploads"
  | "roles"
  | "agents"
  | "fieldOptions"
> &
  Pick<StelisConfig, "roles" | "agents" | "fieldOptions"> & {
    api: ResolvedApi;
    /** Every handler, from every group and plugin. */
    handlers: HandlerList;
    /** Every process manager, from every group and plugin. */
    processManagers: ProcessManagerRecord;
    /** Every read model, from the top level, every group and every plugin. */
    readModels: ReadModelRecord;
    /** Empty when the config names no group. */
    groups: Record<string, ResolvedGroup>;
    uploads: Required<UploadOptions>;
    dynamicBotTemplates: DynamicBotTemplateDef[];
  };

const PORT_RANGE_ERROR = '"port" must be a whole number between 0 and 65535.';

const portNumber = z
  .number()
  .int()
  .min(0, { error: PORT_RANGE_ERROR })
  .max(65535, { error: PORT_RANGE_ERROR });

const seedData = z
  .array(
    z.object({
      kind: z.literal("event").optional(),
      type: z.string().min(1),
      payload: z.unknown(),
      streamId: z.string().min(1).optional(),
    }),
    { error: '"seedData" must be a list of events.' },
  )
  .default([]);

const events = z.record(z.string(), z.custom<EventDef | UiEventDef>(), {
  error: '"events" is required (a Record<string, EventDef | UiEventDef>).',
});

const cacheProjections = z
  .array(
    z.custom<Projection<any, any>>(isProjection, {
      error: 'each entry in "cacheProjections" must be a projection.',
    }),
  )
  .default([]);

const mcp = z
  .object({
    tools: z.array(z.custom<StelisMcpConfig["tools"][number]>()).default([]),
  })
  .default({ tools: [] });

const ui = z
  .array(
    z.object({
      port: portNumber,
      entrypoint: z.string({
        error: 'each entry in "ui" needs an "entrypoint".',
      }),
      statusBar: z
        .object({
          background: z.string().optional(),
          border: z.string().optional(),
          versionOpacity: z
            .number()
            .min(0)
            .max(1, {
              error: '"statusBar.versionOpacity" must be between 0 and 1.',
            })
            .optional(),
        })
        .optional(),
      snapshots: z
        .record(
          z.string(),
          z.custom<Projection<any, any>>(isProjection, {
            error: 'each entry in "snapshots" must be a projection.',
          }),
        )
        .optional(),
    }),
  )
  .default([]);

const handlerList = z.array(z.custom<HandlerDef | QueryHandlerDef>());

const processManagerRecord = z.record(
  z.string(),
  z.custom<ProcessManagerDef>(),
);

const readModelRecord = z
  .record(
    z.string(),
    z.custom<ReadModelRecord[string]>(isReadModel, {
      error:
        'each entry in "readModels" must be a read model from `defineReadModel`.',
    }),
  )
  .default({});

const group = z.strictObject({
  handlers: handlerList.default([]),
  processManagers: processManagerRecord.default({}),
  readModels: readModelRecord,
});

const GROUP_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;

const origins = z
  .array(z.url({ error: 'each entry in "api.origins" is a URL.' }))
  .readonly()
  .optional();

const fieldOptions = z
  .record(
    z.string(),
    z.custom<PluginOptionsProvider>((value) => typeof value === "function"),
  )
  .optional();

const configSchema = z.strictObject({
  plugins: z.array(z.custom<StelisPlugin>()).default([]),
  seedData,
  uploads: z
    .object({
      dir: z.string().min(1).default(DEFAULT_UPLOADS.dir),
      maxFileSize: z
        .number()
        .int()
        .positive()
        .default(DEFAULT_UPLOADS.maxFileSize),
      maxFiles: z.number().int().positive().default(DEFAULT_UPLOADS.maxFiles),
    })
    .prefault({}),
  api: z.strictObject(
    {
      kind: z.literal("local"),
      db: z
        .string({
          error: '"api.db" is a SQLite file path or a Postgres connection URL.',
        })
        .min(1, {
          error: '"api.db" is a SQLite file path or a Postgres connection URL.',
        })
        .optional(),
      port: portNumber.default(DEFAULT_PORT),
      origins,
    },
    { error: '"api" is required: `local({ port, db })` from "stelisjs".' },
  ),
  events,
  commands: z.record(z.string(), z.custom<CommandRecord[string]>()).default({}),
  processManagers: processManagerRecord.default({}),
  handlers: z
    .array(z.custom<HandlerDef | QueryHandlerDef>(), {
      error:
        '"handlers" must be a list. To place handlers in a group, list them under `groups`.',
    })
    .default([]),
  groups: z.record(z.string(), group).optional(),
  readModels: readModelRecord,
  agents: z
    .strictObject({
      claude: z
        .strictObject({
          cwd: z.string().trim().min(1).optional(),
          ...SessionOptions.shape,
          pluginDirs: z.array(z.string().min(1)).optional(),
          mcpConfig: z.array(z.string().min(1)).optional(),
          allowedTools: z.array(z.string().min(1)).optional(),
        })
        .optional(),
    })
    .optional(),
  bots: z.array(z.custom<BotDef>()).default([]),
  channels: z.array(z.custom<ChannelDef>()).default([]),
  workflows: z.array(z.custom<WorkflowDef<any>>()).default([]),
  dynamicBotTemplates: z.array(z.custom<DynamicBotTemplateDef>()).default([]),
  cacheProjections,
  mcp,
  ui,
  fieldOptions,
  botTriggers: z.array(z.custom<BotTriggerSpec>()).default([]),
  roles: z
    .record(z.string(), z.array(z.custom<UserRoles[string][number]>()))
    .optional(),
});

export type HostOnlyKey =
  | "api"
  | "uploads"
  | "roles"
  | "channels"
  | "workflows";

const pluginSchema = z.strictObject({
  plugins: z.array(z.custom<StelisPlugin>()).default([]),
  seedData,
  events,
  commands: z.record(z.string(), z.custom<CommandRecord[string]>()).default({}),
  processManagers: processManagerRecord.default({}),
  handlers: handlerList.default([]),
  readModels: readModelRecord,
  bots: z.array(z.custom<BotDef>()).default([]),
  dynamicBotTemplates: z.array(z.custom<DynamicBotTemplateDef>()).default([]),
  cacheProjections,
  mcp,
  ui,
  name: z.string(),
  description: z.string().optional(),
  icon: z.string().min(1).optional(),
  setupGuide: z
    .strictObject({
      title: z.string().min(1),
      steps: z.array(z.string().min(1)).min(1),
    })
    .optional(),
  userSettings: z
    .custom<NonNullable<StelisPlugin["userSettings"]>>()
    .optional(),
  fieldOptions,
  botTriggers: z.array(z.custom<BotTriggerSpec>()).default([]),
});

export interface LoadedConfig {
  config: ResolvedStelisConfig;
  events: EventRegistry;
  commands: CommandRegistry;
  queries: QueryRegistry;
}

export function resolveConfig(
  config: unknown,
  configPath: string,
): LoadedConfig {
  if (config === null || typeof config !== "object") {
    throw new ConfigError(
      `Config at "${configPath}" must have a default export that is a config object ` +
        `(\`export default { ... } satisfies StelisConfig\`).`,
    );
  }

  const parsed = parseConfig(config, configPath);
  const resolved = inSection("plugins", configPath, () =>
    mergePlugins(parsed, (plugin) => pluginSchema.parse(plugin)),
  );
  resolved.dynamicBotTemplates = inSection(
    "dynamicBotTemplates",
    configPath,
    () =>
      resolved.dynamicBotTemplates.map((template) =>
        defineDynamicBotTemplate(template, resolved.mcp.tools),
      ),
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
  for (const name of commands.keys()) {
    if (events.has(name)) {
      throw new ConfigError(
        `Command "${name}" in config at "${configPath}" shares its name with an event. ` +
          `Names are unique across \`events\` and \`commands\`.`,
      );
    }
  }
  validateQueries(queries, events, configPath);

  for (const [name, def] of Object.entries(resolved.processManagers)) {
    inSection("processManagers", configPath, () =>
      validateProcessManager(def, name),
    );
  }
  inSection("handlers", configPath, () => {
    for (const def of resolved.handlers) {
      validateHandler(def);
    }
  });
  inSection("groups", configPath, () => validateGroups(resolved.groups));

  try {
    assertOneHandlerPerCommand(resolved, commands);
    assertOneHandlerPerQuery(resolved.handlers, queries);
  } catch (cause) {
    throw new ConfigError(
      `${(cause as Error).message} (config at "${configPath}")`,
      { cause },
    );
  }

  inSection("botTriggers", configPath, () =>
    validateBotTriggers(
      "The config",
      resolved.botTriggers,
      Object.values(resolved.events),
    ),
  );
  validateBots(resolved, configPath);
  validateBots(resolved, configPath, "dynamicBotTemplates");
  validateChannels(resolved, configPath);
  validateWorkflows(resolved, configPath);
  inSection("workflows", configPath, () => runWorkflows(resolved));
  validateRoles(resolved, configPath);
  inSection("mcp", configPath, () => {
    validateMcpTools(resolved.mcp.tools);
    const sendable = [
      ...Object.values(resolved.commands),
      ...Object.values(stelisCommands),
      ...Object.values(stelisQueries),
    ];
    for (const tool of resolved.mcp.tools) {
      if (!sendable.includes(toolDef(tool))) {
        throw new TypeError(
          `MCP tool "${toolName(tool)}" must be registered in commands.`,
        );
      }
    }
    for (const bot of [...resolved.bots, ...resolved.dynamicBotTemplates]) {
      for (const tool of bot.mcpTools) {
        if (
          !resolved.mcp.tools.some(
            (listed) => toolDef(listed) === toolDef(tool),
          )
        ) {
          throw new TypeError(
            `Bot "${bot.name}" tool "${toolName(tool)}" must be listed in mcp.tools.`,
          );
        }
      }
    }
    for (const channel of resolved.channels) {
      for (const entry of channel.bots) {
        for (const tool of entry.mcpTools ?? []) {
          if (
            !resolved.mcp.tools.some(
              (listed) => toolDef(listed) === toolDef(tool),
            )
          ) {
            throw new TypeError(
              `Channel "${channel.id}" tool "${toolName(tool)}" for bot "${entry.bot}" must be listed in mcp.tools.`,
            );
          }
        }
      }
    }
    const listed = new Set([
      FINISH_STAGE_TOOL,
      ...resolved.mcp.tools.map(toolName),
    ]);
    for (const workflow of resolved.workflows) {
      for (const { name, command, payload } of workflow.stages) {
        if (
          !isSessionStage(command.name) ||
          payload === undefined ||
          typeof payload === "function"
        ) {
          continue;
        }
        const { tools = [] } = payload as { tools?: readonly string[] };
        const unlisted = tools.find((tool) => !listed.has(tool));
        if (unlisted !== undefined) {
          throw new TypeError(
            `Workflow "${workflow.id}" stage "${name}" tool "${unlisted}" must be listed in mcp.tools.`,
          );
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

function validateGroups(groups: Record<string, ResolvedGroup>): void {
  const groupOf = new Map<HandlerDef | QueryHandlerDef, string>();
  const managedBy = new Map<string, string>();
  let botGroup: string | undefined;
  for (const [group, { handlers, processManagers }] of Object.entries(groups)) {
    if (!GROUP_NAME.test(group)) {
      throw new TypeError(
        `Group name "${group}" must start with a letter and hold only letters, digits, underscores or hyphens.`,
      );
    }
    for (const def of handlers) {
      const other = groupOf.get(def);
      if (other !== undefined) {
        throw new TypeError(
          `Handler for "${def.trigger.name}" is in groups "${other}" and "${group}". A handler is in exactly one group.`,
        );
      }
      groupOf.set(def, group);
      if (isChatCommand(def.trigger.name)) {
        if (botGroup !== undefined && botGroup !== group) {
          throw new TypeError(
            `The channel handlers are in groups "${botGroup}" and "${group}". ` +
              `List them in one group: the process that runs it hosts the bots.`,
          );
        }
        botGroup = group;
      }
    }
    for (const name of Object.keys(processManagers)) {
      const other = managedBy.get(name);
      if (other !== undefined) {
        throw new TypeError(
          `Process manager "${name}" is in groups "${other}" and "${group}". A process manager name is unique across groups.`,
        );
      }
      managedBy.set(name, group);
    }
  }
}

function validateBots(
  config: ResolvedStelisConfig,
  configPath: string,
  collection: "bots" | "dynamicBotTemplates" = "bots",
): void {
  const names = new Set<string>();
  const commands = toolCommands(config);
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
    validateBotTools(bot, configPath, commands);
  }
}

function toolCommands(
  config: ResolvedStelisConfig,
): Set<CommandDef | QueryDef> {
  return new Set<CommandDef | QueryDef>([
    ...Object.values(config.commands).filter(
      (def) => isCommandDef(def) || isQueryDef(def),
    ),
    ...Object.values(stelisCommands),
    ...Object.values(stelisQueries),
  ]);
}

function validateChannels(
  config: ResolvedStelisConfig,
  configPath: string,
): void {
  const ids = new Set<string>();
  const bots = new Map(config.bots.map((bot) => [bot.id, bot]));
  const commands = toolCommands(config);
  for (const channel of config.channels) {
    if (!isChannelDef(channel)) {
      throw new ConfigError(
        `Invalid channel in config at "${configPath}". Each entry in \`channels\` must come from defineChannel().`,
      );
    }
    if (ids.has(channel.id)) {
      throw new ConfigError(
        `Channel "${channel.id}" in config at "${configPath}" is defined twice.`,
      );
    }
    ids.add(channel.id);
    const unknown = channel.bots.find(({ bot }) => !bots.has(bot));
    if (unknown !== undefined) {
      throw new ConfigError(
        `Channel "${channel.id}" in config at "${configPath}" subscribes bot "${unknown.bot}", which is not in \`bots\`.`,
      );
    }
    for (const entry of channel.bots) {
      const bot = bots.get(entry.bot)!;
      const where = `Channel "${channel.id}" bot "${bot.id}"`;
      if (entry.config !== undefined) {
        const settings = z
          .strictObject(bot.configurable)
          .partial()
          .safeParse(entry.config);
        if (!settings.success) {
          throw new ConfigError(
            `${where} in config at "${configPath}" has an invalid config:\n${z.prettifyError(settings.error)}`,
          );
        }
      }
      if (entry.mcpTools !== undefined) {
        validateBotTools(
          { ...bot, mcpTools: entry.mcpTools },
          configPath,
          commands,
          where,
        );
      }
    }
  }
}

function validateWorkflows(
  config: ResolvedStelisConfig,
  configPath: string,
): void {
  const ids = new Set<string>();
  const commands = toolCommands(config);
  const bots = new Set(config.bots.map(({ id }) => id));
  for (const workflow of config.workflows) {
    if (!isWorkflowDef(workflow)) {
      throw new ConfigError(
        `Invalid workflow in config at "${configPath}". Each entry in \`workflows\` must come from defineWorkflow().`,
      );
    }
    if (ids.has(workflow.id)) {
      throw new ConfigError(
        `Workflow "${workflow.id}" in config at "${configPath}" is listed twice in \`workflows\`.`,
      );
    }
    ids.add(workflow.id);
    const supervisor = workflow.supervisor?.id;
    if (supervisor !== undefined && !bots.has(supervisor)) {
      throw new ConfigError(
        `Workflow "${workflow.id}" in config at "${configPath}" has the supervisor "${supervisor}", which is not in \`bots\`.`,
      );
    }
    for (const stage of workflow.stages) {
      if (!commands.has(stage.command)) {
        throw new ConfigError(
          `Workflow "${workflow.id}" stage "${stage.name}" in config at "${configPath}" sends "${stage.command.name}", which is not in \`commands\`.`,
        );
      }
    }
  }
}

function validateRoles(config: ResolvedStelisConfig, configPath: string): void {
  const answered = config.handlers.some(
    (def) => def.trigger.name === ReadUserRole.name,
  );
  if (config.roles !== undefined && !answered) {
    throw new ConfigError(
      `Config at "${configPath}" sets \`roles\` but no handler answers \`${ReadUserRole.name}\`. ` +
        `List a handler for it in \`handlers\`.`,
    );
  }
  if (config.roles === undefined && answered) {
    throw new ConfigError(
      `Config at "${configPath}" answers \`${ReadUserRole.name}\` but sets no \`roles\`.`,
    );
  }
  const known = new Set<unknown>([
    ...Object.values(config.events),
    ...Object.values(config.commands),
    ...Object.values(stelisEvents),
    ...Object.values(stelisCommands),
    ...Object.values(stelisQueries),
  ]);
  for (const [role, entries] of Object.entries(config.roles ?? {})) {
    for (const entry of entries) {
      if (!known.has(entry)) {
        throw new ConfigError(
          `Role "${role}" in config at "${configPath}" lists "${(entry as { name?: unknown } | undefined)?.name}", which is not in \`events\` or \`commands\`.`,
        );
      }
      if (entry === ReadUserRole) {
        throw new ConfigError(
          `Role "${role}" in config at "${configPath}" lists "${ReadUserRole.name}", which only full access may ask.`,
        );
      }
    }
  }
}

function validateBotTools(
  bot: BotDef | DynamicBotTemplateDef,
  configPath: string,
  commands: Set<CommandDef | QueryDef>,
  where = `Bot "${bot.name}"`,
): void {
  const toolNames = new Set<string>();
  for (const tool of bot.mcpTools) {
    if (!isCommandDef(tool) && !isQueryDef(tool)) {
      throw new ConfigError(
        `${where} in config at "${configPath}" lists a tool that is not a command or a query.`,
      );
    }
    const name = toolName(tool);
    if (toolNames.has(name)) {
      throw new ConfigError(
        `${where} lists tool name "${name}" twice. Tool names must be unique.`,
      );
    }
    toolNames.add(name);
    if (!commands.has(toolDef(tool))) {
      throw new ConfigError(
        `${where} in config at "${configPath}" lists tool "${name}", which is not in \`commands\`.`,
      );
    }
  }
}

function runWorkflows(config: ResolvedStelisConfig): void {
  if (config.workflows.length === 0) {
    return;
  }
  const { handlers, processManagers } = workflowHandlers(config);
  const taken = Object.keys(processManagers).find((name) =>
    Object.hasOwn(config.processManagers, name),
  );
  if (taken !== undefined) {
    throw new TypeError(
      `Process manager "${taken}" has the name of one that runs the workflows.`,
    );
  }
  const chatGroup = Object.values(config.groups).find((group) =>
    group.handlers.some((def) => isChatCommand(def.trigger.name)),
  );
  for (const place of chatGroup === undefined
    ? [config]
    : [config, chatGroup]) {
    place.handlers.push(...handlers);
    Object.assign(place.processManagers, processManagers);
  }
}

const IMPORTED_HANDLERS: Readonly<Record<string, string>> = {
  [ExecuteCliCommand.name]: "executeCliCommandHandler",
  [ReadSessionTitle.name]: "readSessionTitleHandler",
  [ReopenRun.name]: "reopenRunHandler",
  [RunAgentSession.name]: "runAgentSessionHandler",
  [SendChannelMessage.name]: "channelHandlers",
  [SendBotReply.name]: "channelHandlers",
  [PostBotMessage.name]: "channelHandlers",
  [PostSystemMessage.name]: "channelHandlers",
  [OpenChannel.name]: "channelHandlers",
  [CreateChannel.name]: "channelHandlers",
  [StopChannel.name]: "channelHandlers",
  [ResetChannelSession.name]: "channelHandlers",
  [SetChannelDirectory.name]: "channelHandlers",
  [CreateDynamicBot.name]: "channelHandlers",
  [UpdateDynamicBot.name]: "channelHandlers",
  [UpdateBotSettings.name]: "channelHandlers",
  [WriteBotProfile.name]: "channelHandlers",
  [SetBotTrigger.name]: "channelHandlers",
  [RemoveBotTrigger.name]: "channelHandlers",
};

const OPTIONAL_HANDLERS: ReadonlySet<string> = new Set([
  StartWorkflow.name,
  StopWorkflow.name,
  AdvanceWorkflow.name,
  FinishStage.name,
  AnswerStage.name,
]);

export function assertEveryCommandHandled(
  commands: CommandRegistry,
  handlers: readonly (HandlerDef | QueryHandlerDef)[],
): void {
  const handled = new Set(handlers.map((def) => def.trigger.name));
  for (const name of commands.keys()) {
    if (handled.has(name) || OPTIONAL_HANDLERS.has(name)) {
      continue;
    }
    throw new ConfigError(missingHandler(name));
  }
}

function missingHandler(name: string): string {
  const imported = IMPORTED_HANDLERS[name];
  if (imported === undefined) {
    return `Command "${name}" has no handler.`;
  }
  if (isChatCommand(name)) {
    return `Command "${name}" has no handler. Import \`channelHandlers\` from "stelisjs" and spread it into \`handlers\`.`;
  }
  return `Command "${name}" has no handler. Import \`${imported}\` from "stelisjs" and list it in \`handlers\`.`;
}

export function assertOneHandlerPerCommand(
  declared: Pick<ResolvedStelisConfig, "handlers">,
  commands: CommandRegistry,
): void {
  const handled = new Set<string>();
  for (const def of declared.handlers) {
    if (isQueryHandler(def)) {
      continue;
    }
    const name = def.trigger.name;
    if (!commands.has(name) && !Object.hasOwn(IMPORTED_HANDLERS, name)) {
      throw new Error(
        `Handler for "${name}" triggers on command "${name}", which is not in \`commands\`.`,
      );
    }
    if (handled.has(name)) {
      throw new Error(
        `Command "${name}" has two handlers. A command is handled by exactly one handler.`,
      );
    }
    handled.add(name);
  }
  for (const name of commands.keys()) {
    if (!handled.has(name)) {
      throw new Error(
        `Command "${name}" has no handler. Every command in \`commands\` is the ` +
          `trigger of exactly one handler.`,
      );
    }
  }
}

function validateQueries(
  queries: QueryRegistry,
  events: EventRegistry,
  configPath: string,
): void {
  for (const def of queries.values()) {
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
    if (!queries.has(name) && name !== ReadUserRole.name) {
      throw new Error(
        `handler for "${name}" answers query "${name}", which is not in \`commands\`.`,
      );
    }
    if (handled.has(name)) {
      throw new Error(`Query "${name}" has two handlers.`);
    }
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

function parseConfig(
  config: unknown,
  configPath: string,
): ResolvedStelisConfig {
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
  const { groups, ...rest } = result.data;
  if (groups === undefined) {
    return { ...rest, groups: {} };
  }
  const topLevel = (["handlers", "processManagers"] as const).filter(
    (key) => (config as Record<string, unknown>)[key] !== undefined,
  );
  if (topLevel.length > 0) {
    throw new ConfigError(
      `Config at "${configPath}" sets \`groups\` and \`${topLevel.join("` and `")}\`. ` +
        `With \`groups\`, every handler and process manager belongs in a group.`,
    );
  }
  const readModels = inSection("readModels", configPath, () =>
    gatherReadModels(rest.readModels, groups),
  );
  const members = Object.values(groups);
  return {
    ...rest,
    readModels,
    handlers: members.flatMap((member) => member.handlers),
    processManagers: Object.fromEntries(
      members.flatMap((member) => Object.entries(member.processManagers)),
    ),
    groups,
  };
}

function gatherReadModels(
  topLevel: ReadModelRecord,
  groups: Record<string, ResolvedGroup>,
): ReadModelRecord {
  const placedIn = new Map<string, string>(
    Object.keys(topLevel).map((name) => [name, "the top level"]),
  );
  for (const [group, { readModels }] of Object.entries(groups)) {
    for (const name of Object.keys(readModels)) {
      const other = placedIn.get(name);
      if (other !== undefined) {
        throw new TypeError(
          `Read model "${name}" is in ${other} and in group "${group}". A read model name is in one place only.`,
        );
      }
      placedIn.set(name, `group "${group}"`);
    }
  }
  return Object.assign(
    {},
    topLevel,
    ...Object.values(groups).map((group) => group.readModels),
  ) as ReadModelRecord;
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
