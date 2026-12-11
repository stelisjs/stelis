import type {
  HostOnlyKey,
  ResolvedStelisConfig,
  StelisConfig,
} from "../services/config.js";
import {
  buildEventRegistry,
  isEventDef,
  type EventDef,
} from "../../eventsourcing/definitions/event.js";
import { buildCommandRegistry } from "../../eventsourcing/definitions/command.js";
import { z } from "zod";
import type { BotTool } from "../../bots/definitions/bot.js";
import {
  validateBotTriggers,
  type BotTriggerSpec,
} from "../../bots/definitions/bot-trigger.js";

export interface PluginSetupGuide {
  title: string;
  steps: string[];
}

export type StelisPlugin = Omit<StelisConfig, HostOnlyKey | "groups"> & {
  name: string;
  description?: string;
  icon?: string;
  setupGuide?: PluginSetupGuide;
  userSettings?: EventDef<string, z.ZodObject>;
};

export function definePlugin<const Config extends StelisPlugin>(
  config: Config,
): Config {
  if (
    !/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(config.name) ||
    config.name === "stelis"
  ) {
    throw new TypeError(
      `Plugin name "${config.name}" must start with a letter, contain only letters, digits, underscores or hyphens, and cannot be "stelis".`,
    );
  }
  if (config.userSettings !== undefined) {
    if (
      !isEventDef(config.userSettings) ||
      !(config.userSettings.schema instanceof z.ZodObject)
    ) {
      throw new TypeError(
        `Plugin "${config.name}" userSettings must be an event with a Zod object schema.`,
      );
    }
    if (!Object.values(config.events).includes(config.userSettings)) {
      throw new TypeError(
        `Plugin "${config.name}" userSettings event must be registered in its events.`,
      );
    }
  }
  if (config.botTriggers !== undefined) {
    validateBotTriggers(
      `Plugin "${config.name}"`,
      config.botTriggers,
      Object.values(config.events),
    );
  }
  for (const definitions of [
    buildEventRegistry(config.events),
    buildCommandRegistry(config.commands ?? {}),
  ]) {
    for (const name of definitions.keys()) {
      if (
        !name.startsWith(`${config.name}.`) ||
        name.length === config.name.length + 1
      ) {
        throw new TypeError(
          `Plugin "${config.name}" definition "${name}" must use the "${config.name}." namespace.`,
        );
      }
    }
  }
  return config;
}

type ResolvedPlugin = Omit<ResolvedStelisConfig, HostOnlyKey | "groups"> & {
  name: string;
  description?: string;
  icon?: string;
  setupGuide?: PluginSetupGuide;
  userSettings?: EventDef<string, z.ZodObject>;
};

export function mergePlugins(
  host: ResolvedStelisConfig,
  parse: (plugin: StelisPlugin) => ResolvedPlugin,
): ResolvedStelisConfig {
  const merged = {
    ...host,
    events: { ...host.events },
    commands: { ...host.commands },
    seedData: [...host.seedData],
    processManagers: { ...host.processManagers },
    readModels: { ...host.readModels },
    handlers: [...host.handlers],
    bots: [...host.bots],
    dynamicBotTemplates: [...host.dynamicBotTemplates],
    ui: [...host.ui],
    cacheProjections: [...host.cacheProjections],
    mcp: { tools: [...host.mcp.tools] },
  };
  const names = new Set<string>();
  const visiting = new Set<StelisPlugin>();

  function visit(input: StelisPlugin): void {
    if (visiting.has(input)) {
      throw new TypeError("Circular plugin dependency.");
    }
    visiting.add(input);
    const plugin = definePlugin(parse(input));
    if (names.has(plugin.name)) {
      throw new TypeError(
        `Plugin "${plugin.name}" is declared twice. Each plugin needs its own name.`,
      );
    }
    names.add(plugin.name);
    for (const child of plugin.plugins) {
      visit(child);
    }
    for (const section of [
      "events",
      "commands",
      "processManagers",
      "readModels",
    ] as const) {
      for (const [key, value] of Object.entries(plugin[section])) {
        const targetKey = `${plugin.name}.${key}`;
        if (Object.hasOwn(merged[section], targetKey)) {
          throw new TypeError(
            `Plugin "${plugin.name}" duplicates ${section} entry "${targetKey}".`,
          );
        }
        Object.defineProperty(merged[section], targetKey, {
          value,
          enumerable: true,
          configurable: true,
          writable: true,
        });
      }
    }
    for (const section of [
      "seedData",
      "handlers",
      "bots",
      "dynamicBotTemplates",
      "ui",
      "cacheProjections",
    ] as const) {
      (merged[section] as unknown[]).push(...plugin[section]);
    }
    merged.mcp.tools.push(...plugin.mcp.tools);
    visiting.delete(input);
  }

  for (const plugin of host.plugins) {
    visit(plugin);
  }
  return merged;
}

export function* pluginTree(
  plugins: readonly StelisPlugin[],
): Generator<StelisPlugin> {
  for (const plugin of plugins) {
    yield* pluginTree(plugin.plugins ?? []);
    yield plugin;
  }
}

export function pluginTools(
  plugins: readonly StelisPlugin[],
): Map<string, readonly BotTool[]> {
  return new Map(
    [...pluginTree(plugins)].map((plugin) => [
      plugin.name,
      plugin.mcp?.tools ?? [],
    ]),
  );
}

export interface BotTriggerCatalogue {
  app: readonly BotTriggerSpec[];
  plugins: ReadonlyMap<string, readonly BotTriggerSpec[]>;
}

export function botTriggerCatalogue(config: {
  botTriggers?: readonly BotTriggerSpec[];
  plugins: readonly StelisPlugin[];
}): BotTriggerCatalogue {
  return {
    app: config.botTriggers ?? [],
    plugins: new Map(
      [...pluginTree(config.plugins)].map((plugin) => [
        plugin.name,
        plugin.botTriggers ?? [],
      ]),
    ),
  };
}
