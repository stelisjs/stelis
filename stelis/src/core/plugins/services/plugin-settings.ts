import { z } from "zod";
import {
  pluginTree,
  type StelisPlugin,
} from "../../config/definitions/plugin.js";
import { toolName } from "../../bots/definitions/bot.js";
import type { EventLog } from "../../eventsourcing/services/event-log.js";
import {
  PluginSettingsRefused,
  UnknownPlugin,
} from "../errors/plugin-errors.js";
import {
  inspectInputSchema,
  type JsonSchema,
} from "../../runs/services/schema-inspection.js";

const settingsBody = z
  .object({ values: z.record(z.string(), z.unknown()) })
  .strict();

export class PluginSettings {
  private readonly plugins = new Map<string, StelisPlugin>();
  private readonly schemas = new Map<string, JsonSchema>();
  private readonly log: EventLog;
  private lastSave: Promise<unknown> = Promise.resolve();

  constructor(plugins: readonly StelisPlugin[], log: EventLog) {
    this.log = log;
    for (const plugin of pluginTree(plugins)) {
      this.plugins.set(plugin.name, plugin);
      if (plugin.userSettings) {
        this.schemas.set(
          plugin.name,
          inspectInputSchema(plugin.userSettings.schema).schema,
        );
      }
    }
  }

  async list() {
    return Promise.all([...this.plugins.keys()].map((name) => this.get(name)));
  }

  async get(name: string) {
    const plugin = this.find(name);
    const schema = this.schemas.get(name);
    const properties = (schema?.properties ?? {}) as Record<string, JsonSchema>;
    let values: Record<string, unknown> = {};
    let saved = false;
    if (plugin.userSettings) {
      for await (const event of this.log.read({
        types: [plugin.userSettings.name],
      })) {
        values = event.payload as Record<string, unknown>;
        saved = true;
      }
    }
    return {
      name,
      description: plugin.description,
      icon: plugin.icon,
      setupGuide: plugin.setupGuide,
      tools: (plugin.mcp?.tools ?? []).map(toolName),
      botTriggers: (plugin.botTriggers ?? []).map((spec) => spec.event.name),
      schema: schema ?? null,
      values: Object.fromEntries(
        Object.entries(values).filter(([key]) =>
          Object.hasOwn(properties, key),
        ),
      ),
      configured:
        saved || (plugin.userSettings?.schema.safeParse({}).success ?? true),
    };
  }

  save(name: string, body: unknown) {
    const result = this.lastSave.then(() => this.append(name, body));
    this.lastSave = result.catch(() => {});
    return result;
  }

  private async append(name: string, body: unknown) {
    const plugin = this.find(name);
    if (!plugin.userSettings) {
      throw new PluginSettingsRefused(
        "no_plugin_settings",
        "This plugin has no settings.",
      );
    }
    const input = settingsBody.safeParse(body);
    if (!input.success) {
      throw new PluginSettingsRefused(
        "invalid_plugin_settings",
        "Expected { values: { ... } }.",
      );
    }
    const values = input.data.values;
    const parsed = plugin.userSettings.schema.safeParse(values);
    if (!parsed.success) {
      throw new PluginSettingsRefused(
        "invalid_plugin_settings",
        "Check the highlighted settings.",
        parsed.error.issues.map(({ path }) => ({
          path,
          message: "Enter a valid value.",
        })),
      );
    }
    await this.log.append(
      { type: plugin.userSettings.name, payload: values },
      { origin: "ui:plugin-settings" },
    );
    return this.get(name);
  }

  private find(name: string) {
    const plugin = this.plugins.get(name);
    if (!plugin) {
      throw new UnknownPlugin(name);
    }
    return plugin;
  }
}
