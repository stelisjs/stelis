import type { ResolvedStelisConfig, StelisConfig } from "./config.js";
import { buildEventRegistry, isEventDef, type EventDef } from "../event-store/event.js";
import { buildCommandRegistry } from "../event-store/command.js";
import { z } from "zod";
import type { PluginOptionsProvider } from "./plugin-options.js";

export type StelisPlugin = Omit<StelisConfig, "db" | "port" | "emitFromUi" | "uploads"> & {
  name: string;
  description?: string;
  icon?: string;
  userSettings?: EventDef<string, z.ZodObject>;
  fieldOptions?: Record<string, PluginOptionsProvider>;
};

export function definePlugin<const Config extends StelisPlugin>(config: Config): Config {
  if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(config.name) || config.name === "stelis") {
    throw new TypeError(
      `Plugin name "${config.name}" must start with a letter, contain only letters, digits, underscores or hyphens, and cannot be "stelis".`,
    );
  }
  if (config.userSettings !== undefined) {
    if (!isEventDef(config.userSettings) || !(config.userSettings.schema instanceof z.ZodObject)) {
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
  for (const definitions of [
    buildEventRegistry(config.events),
    buildCommandRegistry(config.commands ?? {}),
  ]) {
    for (const name of definitions.keys()) {
      if (!name.startsWith(`${config.name}.`) || name.length === config.name.length + 1) {
        throw new TypeError(
          `Plugin "${config.name}" definition "${name}" must use the "${config.name}." namespace.`,
        );
      }
    }
  }
  return config;
}

type ResolvedPlugin = Omit<ResolvedStelisConfig, "db" | "port" | "emitFromUi" | "uploads"> & {
  name: string;
  description?: string;
  icon?: string;
  userSettings?: EventDef<string, z.ZodObject>;
  fieldOptions?: Record<string, PluginOptionsProvider>;
};

export function mergePlugins(
  host: ResolvedStelisConfig,
  parse: (plugin: StelisPlugin) => ResolvedPlugin,
): ResolvedStelisConfig {
  const merged = {
    ...host,
    events: { ...host.events },
    commands: { ...host.commands },
    tasks: { ...host.tasks },
    seedData: [...host.seedData],
    workflows: [...host.workflows],
    handlers: [...host.handlers],
    bots: [...host.bots],
    dynamicBotTemplates: [...host.dynamicBotTemplates],
    triggerTemplates: [...host.triggerTemplates],
    ui: [...host.ui],
    mcp: { tools: [...host.mcp.tools] },
  };
  const names = new Set<string>();
  const visiting = new Set<StelisPlugin>();

  function visit(input: StelisPlugin): void {
    if (visiting.has(input)) throw new TypeError("Circular plugin dependency.");
    visiting.add(input);
    const plugin = definePlugin(parse(input));
    if (names.has(plugin.name)) {
      throw new TypeError(
        `Plugin "${plugin.name}" is declared twice. Each plugin needs its own name.`,
      );
    }
    names.add(plugin.name);
    for (const child of plugin.plugins) visit(child);
    for (const section of ["events", "commands", "tasks"] as const) {
      for (const [key, value] of Object.entries(plugin[section])) {
        const targetKey =
          section === "events" || section === "commands" ? `${plugin.name}.${key}` : key;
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
      "workflows",
      "handlers",
      "bots",
      "dynamicBotTemplates",
      "triggerTemplates",
      "ui",
    ] as const) {
      // Each section keeps its own element type; the loop never mixes sections.
      (merged[section] as unknown[]).push(...plugin[section]);
    }
    merged.mcp.tools.push(...plugin.mcp.tools);
    visiting.delete(input);
  }

  for (const plugin of host.plugins) visit(plugin);
  return merged;
}

/** Children before their parent. */
export function* pluginTree(plugins: readonly StelisPlugin[]): Generator<StelisPlugin> {
  for (const plugin of plugins) {
    yield* pluginTree(plugin.plugins ?? []);
    yield plugin;
  }
}
